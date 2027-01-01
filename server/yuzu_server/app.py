"""HTTP API of the encrypted file store."""
import base64
import binascii
import hashlib
import hmac
import logging
import mimetypes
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
MAX_FAILURES = 10  # rejected tokens per address…
FAILURE_WINDOW = 60.0  # …over this duration, in seconds


class Setup(BaseModel):
    salt: str = Field(pattern=r'^[0-9a-f]{32}$')
    token: str = Field(pattern=r'^[0-9a-f]{64}$')
    vault_key: str = Field(max_length=100_000)  # vault-key.age in base64


def _etag(version: str) -> str:
    return f'"{version}"'


def _unquote(value: Optional[str]) -> Optional[str]:
    return None if value is None else value.strip().strip('"')


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_app(data_dir: Path, static_dir: Optional[Path] = None, downloads_dir: Optional[Path] = None) -> FastAPI:
    store = FileStore(data_dir)
    app = FastAPI(title='yuzu', docs_url=None, redoc_url=None, openapi_url=None)
    failures: dict[str, deque] = defaultdict(deque)

    def check_token(request: Request, authorization: Optional[str] = Header(None)):
        """The client derives the token from the password; the server only keeps its hash."""
        client = request.client.host if request.client else '?'
        recent = failures[client]
        now = time.monotonic()
        while recent and now - recent[0] > FAILURE_WINDOW:
            recent.popleft()
        if len(recent) >= MAX_FAILURES:
            raise HTTPException(429, 'too many attempts, try again in a minute')

        auth = store.read_auth()
        token = authorization[len('Bearer '):] if authorization and authorization.startswith('Bearer ') else ''
        if auth is None or not hmac.compare_digest(_token_hash(token), auth['token_sha256']):
            recent.append(now)
            logger.warning('token rejected for %s', client)
            raise HTTPException(401, 'access denied', headers={'WWW-Authenticate': 'Bearer'})

    def note_id(file_id: str) -> str:
        try:
            store._note_path(file_id)
        except ValueError as error:
            raise HTTPException(400, str(error))
        return file_id

    def file_response(data: Optional[bytes]) -> Response:
        if data is None:
            raise HTTPException(404, 'file not found')
        return Response(data, media_type=MEDIA_TYPE,
                        headers={'ETag': _etag(version_of(data)), 'Cache-Control': 'no-store'})

    auth = [Depends(check_token)]

    # Without a token: what is needed to derive the token, and vault creation.

    @app.get('/api/auth')
    def get_auth():
        """The salt the client uses to derive its token from the password. 404 until a vault exists."""
        current = store.read_auth()
        if current is None:
            raise HTTPException(404, 'no vault')
        return Response(content=f'{{"salt": "{current["salt"]}"}}', media_type='application/json',
                        headers={'Cache-Control': 'no-store'})

    @app.post('/api/setup', status_code=201)
    def setup(body: Setup):
        """Create the vault. Open to anyone, but only once: refused as soon as a vault exists."""
        try:
            vault_key = base64.b64decode(body.vault_key, validate=True)
        except binascii.Error:
            raise HTTPException(400, 'vault_key must be base64')
        if not vault_key:
            raise HTTPException(400, 'empty vault_key')
        try:
            store.create_vault(body.salt, _token_hash(body.token), vault_key)
        except Conflict:
            raise HTTPException(409, 'a vault already exists')
        return {}

    # With a token.

    @app.get('/api/vault-key', dependencies=auth)
    def get_vault_key():
        return file_response(store.read_vault_key())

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
            raise HTTPException(400, 'empty content')
        if len(data) > MAX_SIZE:
            raise HTTPException(413, 'file too large')
        try:
            version = store.write(file_id, data, if_match=_unquote(if_match), if_none_match=_unquote(if_none_match))
        except Conflict as conflict:
            headers = {'ETag': _etag(conflict.current)} if conflict.current else {}
            raise HTTPException(412, 'conflict: the base version is no longer the current version', headers=headers)
        except PreconditionRequired:
            raise HTTPException(428, 'If-Match or If-None-Match: * required')
        return Response(status_code=200, headers={'ETag': _etag(version)})

    @app.delete('/api/files/{file_id}', dependencies=auth)
    def delete_file(file_id: str = Depends(note_id), if_match: Optional[str] = Header(None)):
        try:
            existed = store.delete(file_id, _unquote(if_match))
        except Conflict as conflict:
            raise HTTPException(412, 'conflict: the note has changed', headers={'ETag': _etag(conflict.current)})
        except PreconditionRequired:
            raise HTTPException(428, 'If-Match required')
        if not existed:
            raise HTTPException(404, 'file not found')
        return Response(status_code=204)

    # The installed applications, for the webapp to offer them. Nothing secret: no token.
    if downloads_dir is not None:
        # Not a type every Python knows; Android only offers to install a file that has it.
        mimetypes.add_type('application/vnd.android.package-archive', '.apk')
        # Unknown to Python: without a type, the webapp could not tell it from a missing file.
        mimetypes.add_type('application/vnd.appimage', '.appimage')
        app.mount('/download', StaticFiles(directory=downloads_dir), name='downloads')
    if static_dir is not None:
        app.mount('/', StaticFiles(directory=static_dir, html=True), name='webapp')
    return app
