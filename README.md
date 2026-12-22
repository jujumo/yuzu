# yuzu

Study for a small encrypted notes vault, self-hosted and usable offline.

## Requirements

- Single user, on Windows, Android and Linux.
- Server in Docker on a Synology NAS or Debian.
- Markdown notes with images and tables, editable offline and then synced.
- End-to-end encryption, encrypted local cache.
- Password or biometrics on every opening.
- Webapp, plus an Android client to guarantee offline use.
- No database: Markdown files (fewer than 100), encrypted one by one.
- Simple sync, without history: the server refuses a conflicting change and the user decides.

## Documents

- [Comparison of Joplin and its alternatives](docs/comparison.md)
- [Estimate for a custom build](docs/estimation.md)

## Recommendation

No existing solution ticks every box. Self-hosted Standard Notes comes closest, at the cost of a subscription for Markdown with images. A custom build (PWA + Android client + encrypted file store, no database, sync conflicts resolved by the user) represents 29 to 48 days for an MVP, 38 to 64 days with biometrics and Joplin import.

## Prototype

A first prototype covers the server and the webapp: creating and unlocking the vault, Markdown notes (reading, editing, deleting), local cache, sync and conflict resolution. The editor has a toolbar (bold, italic, links, link to a note, code, lists, checkboxes, headings, table, date, image) and a side-by-side preview. Images are embedded in the note in base64, downscaled to 1600 px; a note cannot exceed 8 MB. Not yet: Android client, biometrics, attachments other than images, drawing, search, service worker.

### Run

```
make up                     # builds the image and starts the container
```

On first launch, `make up` creates `.env` (user owning the files, port) and the `data` folder. `make` alone lists the other targets: `build`, `down`, `logs`, `status`, `test`.

Open <http://localhost:8000> and choose a password: the vault is created on first opening. There is nothing else to remember: access to the server is protected by a token derived from the password. The webapp requires `localhost` or HTTPS.

### Encrypted files

They are in `./data`, on the host: `identity.age` (the vault key, encrypted with the password), `notes/<id>.md.age`, and `auth.json` (what is needed to verify the access token; not needed for decryption). Removing the container or the image does not touch them; backing up the vault amounts to copying this folder.

The format is that of [age](https://age-encryption.org). To decrypt everything without yuzu:

```
tools/decrypt.sh data decrypted-notes
```

### Develop

```
cd server && python -m venv .venv && .venv/bin/pip install -e '.[test]' && .venv/bin/pytest
.venv/bin/yuzu_server --data_dir ../data --port 8000

cd web && npm install && npm test && npm run check
npm run dev                 # webapp on http://localhost:5173, API proxied to port 8000
```

- `server/`: file store (FastAPI), no database.
- `web/`: webapp (Svelte, TypeScript). The sync code is in `web/src/lib/sync.ts`.
