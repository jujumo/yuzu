"""API HTTP du dépôt de fichiers chiffrés."""
import base64
import binascii
import hashlib
import hmac
import logging
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .store import Conflict, FileStore, PreconditionRequired, version_of

logger = logging.getLogger(__name__)

MAX_SIZE = 10 * 1024 * 1024
MEDIA_TYPE = 'application/octet-stream'
MAX_FAILURES = 10  # jetons refusés par adresse…
FAILURE_WINDOW = 60.0  # …sur cette durée, en secondes


class Setup(BaseModel):
    salt: str = Field(pattern=r'^[0-9a-f]{32}$')
    token: str = Field(pattern=r'^[0-9a-f]{64}$')
    identity: str = Field(max_length=100_000)  # identity.age en base64


def _etag(version: str) -> str:
    return f'"{version}"'


def _unquote(value: Optional[str]) -> Optional[str]:
    return None if value is None else value.strip().strip('"')


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_app(data_dir: Path, static_dir: Optional[Path] = None) -> FastAPI:
    store = FileStore(data_dir)
    app = FastAPI(title='yuzu', docs_url=None, redoc_url=None, openapi_url=None)
    failures: dict[str, deque] = defaultdict(deque)

    def check_token(request: Request, authorization: Optional[str] = Header(None)):
        """Le jeton est dérivé du mot de passe par le client ; le serveur n'en garde que l'empreinte."""
        client = request.client.host if request.client else '?'
        recent = failures[client]
        now = time.monotonic()
        while recent and now - recent[0] > FAILURE_WINDOW:
            recent.popleft()
        if len(recent) >= MAX_FAILURES:
            raise HTTPException(429, 'trop de tentatives, réessaie dans une minute')

        auth = store.read_auth()
        token = authorization[len('Bearer '):] if authorization and authorization.startswith('Bearer ') else ''
        if auth is None or not hmac.compare_digest(_token_hash(token), auth['token_sha256']):
            recent.append(now)
            logger.warning('jeton refusé pour %s', client)
            raise HTTPException(401, 'accès refusé', headers={'WWW-Authenticate': 'Bearer'})

    def note_id(file_id: str) -> str:
        try:
            store._note_path(file_id)
        except ValueError as error:
            raise HTTPException(400, str(error))
        return file_id

    def file_response(data: Optional[bytes]) -> Response:
        if data is None:
            raise HTTPException(404, 'fichier absent')
        return Response(data, media_type=MEDIA_TYPE,
                        headers={'ETag': _etag(version_of(data)), 'Cache-Control': 'no-store'})

    auth = [Depends(check_token)]

    # Sans jeton : de quoi dériver le jeton, et la création du coffre.

    @app.get('/api/auth')
    def get_auth():
        """Le sel avec lequel le client dérive son jeton du mot de passe. 404 tant qu'il n'y a pas de coffre."""
        current = store.read_auth()
        if current is None:
            raise HTTPException(404, 'aucun coffre')
        return Response(content=f'{{"salt": "{current["salt"]}"}}', media_type='application/json',
                        headers={'Cache-Control': 'no-store'})

    @app.post('/api/setup', status_code=201)
    def setup(body: Setup):
        """Crée le coffre. Ouvert à tous, mais une seule fois : refusé dès qu'un coffre existe."""
        try:
            identity = base64.b64decode(body.identity, validate=True)
        except binascii.Error:
            raise HTTPException(400, 'identity doit être en base64')
        if not identity:
            raise HTTPException(400, 'identity vide')
        try:
            store.create_vault(body.salt, _token_hash(body.token), identity)
        except Conflict:
            raise HTTPException(409, 'un coffre existe déjà')
        return {}

    # Avec jeton.

    @app.get('/api/identity', dependencies=auth)
    def get_identity():
        return file_response(store.read_identity())

    @app.get('/api/files', dependencies=auth)
    def list_files():
        return store.list()

    @app.get('/api/files/{file_id}', dependencies=auth)
    def get_file(file_id: str = Depends(note_id)):
        return file_response(store.read(file_id))

    @app.put('/api/files/{file_id}', dependencies=auth)
    async def put_file(request: Request, file_id: str = Depends(note_id), if_match: Optional[str] = Header(None),
                       if_none_match: Optional[str] = Header(None)):
        data = await request.body()
        if not data:
            raise HTTPException(400, 'contenu vide')
        if len(data) > MAX_SIZE:
            raise HTTPException(413, 'fichier trop gros')
        try:
            version = store.write(file_id, data, if_match=_unquote(if_match), if_none_match=_unquote(if_none_match))
        except Conflict as conflict:
            headers = {'ETag': _etag(conflict.current)} if conflict.current else {}
            raise HTTPException(412, 'conflit : la version de base n\'est plus la version courante', headers=headers)
        except PreconditionRequired:
            raise HTTPException(428, 'If-Match ou If-None-Match: * obligatoire')
        return Response(status_code=200, headers={'ETag': _etag(version)})

    @app.delete('/api/files/{file_id}', dependencies=auth)
    def delete_file(file_id: str = Depends(note_id), if_match: Optional[str] = Header(None)):
        try:
            existed = store.delete(file_id, _unquote(if_match))
        except Conflict as conflict:
            raise HTTPException(412, 'conflit : la note a changé', headers={'ETag': _etag(conflict.current)})
        except PreconditionRequired:
            raise HTTPException(428, 'If-Match obligatoire')
        if not existed:
            raise HTTPException(404, 'fichier absent')
        return Response(status_code=204)

    if static_dir is not None:
        app.mount('/', StaticFiles(directory=static_dir, html=True), name='webapp')
    return app
