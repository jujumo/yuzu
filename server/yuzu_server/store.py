"""Dépôt de fichiers chiffrés : un fichier par note, sans base de données.

La version d'un fichier est l'empreinte SHA-256 de son contenu. Le serveur ne
sait rien déchiffrer.
"""
import hashlib
import json
import logging
import os
import re
import threading
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

ID_PATTERN = re.compile(r'^[a-z0-9]{8,64}$')
NOTE_SUFFIX = '.md.age'
IDENTITY_FILE = 'identity.age'
AUTH_FILE = 'auth.json'
ANY = '*'


class Conflict(Exception):
    """La version de base de l'écriture n'est pas la version courante."""

    def __init__(self, current: Optional[str]):
        super().__init__(f'version courante : {current}')
        self.current = current


class PreconditionRequired(Exception):
    """L'écriture n'indique pas sur quelle version elle est basée."""


def version_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class FileStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.notes = self.root / 'notes'
        self.notes.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()  # applique les écritures dans l'ordre d'arrivée

    def _note_path(self, note_id: str) -> Path:
        if not ID_PATTERN.match(note_id):
            raise ValueError(f'identifiant invalide : {note_id!r}')
        return self.notes / f'{note_id}{NOTE_SUFFIX}'

    @staticmethod
    def _read(path: Path) -> Optional[bytes]:
        try:
            return path.read_bytes()
        except FileNotFoundError:
            return None

    @staticmethod
    def _write_atomic(path: Path, data: bytes):
        tmp = path.with_name(f'.{path.name}.tmp')
        with open(tmp, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)

    def _conditional_write(self, path: Path, data: bytes, if_match: Optional[str], if_none_match: Optional[str]) -> str:
        with self._lock:
            current = self._read(path)
            current_version = None if current is None else version_of(current)
            if if_none_match == ANY:
                if current is not None:
                    raise Conflict(current_version)
            elif if_match is not None:
                if current_version != if_match:
                    raise Conflict(current_version)
            else:
                raise PreconditionRequired()
            self._write_atomic(path, data)
        version = version_of(data)
        logger.info('écrit %s (version %s)', path.name, version[:12])
        return version

    # notes

    def list(self) -> list[dict]:
        entries = []
        for path in sorted(self.notes.glob(f'*{NOTE_SUFFIX}')):
            data = self._read(path)
            if data is not None:
                entries.append({'id': path.name[:-len(NOTE_SUFFIX)], 'version': version_of(data)})
        return entries

    def read(self, note_id: str) -> Optional[bytes]:
        return self._read(self._note_path(note_id))

    def write(self, note_id: str, data: bytes, if_match: Optional[str] = None,
              if_none_match: Optional[str] = None) -> str:
        return self._conditional_write(self._note_path(note_id), data, if_match, if_none_match)

    def delete(self, note_id: str, if_match: Optional[str]) -> bool:
        """Supprime la note. Renvoie False si elle n'existait déjà plus."""
        path = self._note_path(note_id)
        if if_match is None:
            raise PreconditionRequired()
        with self._lock:
            current = self._read(path)
            if current is None:
                return False
            if version_of(current) != if_match:
                raise Conflict(version_of(current))
            path.unlink()
        logger.info('supprimé %s', path.name)
        return True

    # clé du coffre

    def read_identity(self) -> Optional[bytes]:
        return self._read(self.root / IDENTITY_FILE)

    def read_auth(self) -> Optional[dict]:
        """Sel et empreinte du jeton d'accès, tous deux dérivés du mot de passe par le client."""
        raw = self._read(self.root / AUTH_FILE)
        return None if raw is None else json.loads(raw)

    def create_vault(self, salt: str, token_hash: str, identity: bytes):
        """Crée le coffre : la clé chiffrée et de quoi vérifier le jeton. Une seule fois."""
        with self._lock:
            if self._read(self.root / AUTH_FILE) is not None or self._read(self.root / IDENTITY_FILE) is not None:
                raise Conflict(None)
            self._write_atomic(self.root / IDENTITY_FILE, identity)
            self._write_atomic(self.root / AUTH_FILE, json.dumps({'salt': salt, 'token_sha256': token_hash}).encode())
        logger.info('coffre créé')
