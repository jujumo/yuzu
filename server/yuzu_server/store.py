"""Encrypted file store: one file per note, no database.

A file's version is the SHA-256 hash of its content. The server cannot decrypt
anything.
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
VAULT_KEY_FILE = 'vault-key.age'
LEGACY_VAULT_KEY_FILE = 'identity.age'  # name used by the first prototype
AUTH_FILE = 'auth.json'
ANY = '*'


class Conflict(Exception):
    """The base version of the write is not the current version."""

    def __init__(self, current: Optional[str]):
        super().__init__(f'current version: {current}')
        self.current = current


class PreconditionRequired(Exception):
    """The write does not say which version it is based on."""


def version_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class FileStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.notes = self.root / 'notes'
        self.notes.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()  # applies writes in order of arrival
        legacy, current = self.root / LEGACY_VAULT_KEY_FILE, self.root / VAULT_KEY_FILE
        if legacy.exists() and not current.exists():
            legacy.rename(current)
            logger.info('renamed %s to %s', legacy.name, current.name)

    def _note_path(self, note_id: str) -> Path:
        if not ID_PATTERN.match(note_id):
            raise ValueError(f'invalid id: {note_id!r}')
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
        logger.info('wrote %s (version %s)', path.name, version[:12])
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
        """Delete the note. Return False if it was already gone."""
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
        logger.info('deleted %s', path.name)
        return True

    # vault key

    def read_vault_key(self) -> Optional[bytes]:
        return self._read(self.root / VAULT_KEY_FILE)

    def read_auth(self) -> Optional[dict]:
        """Salt and hash of the access token, which the client derives from the password."""
        raw = self._read(self.root / AUTH_FILE)
        return None if raw is None else json.loads(raw)

    def create_vault(self, salt: str, token_hash: str, vault_key: bytes):
        """Create the vault: the encrypted key and what is needed to verify the token. Only once."""
        with self._lock:
            if self._read(self.root / AUTH_FILE) is not None or self._read(self.root / VAULT_KEY_FILE) is not None:
                raise Conflict(None)
            self._write_atomic(self.root / VAULT_KEY_FILE, vault_key)
            self._write_atomic(self.root / AUTH_FILE, json.dumps({'salt': salt, 'token_sha256': token_hash}).encode())
        logger.info('vault created')
