# yuzu

Study for a small encrypted notes vault, self-hosted and usable offline.

## Requirements

- Single user, on Windows, Android and Linux.
- Server in Docker on a Synology NAS or Debian.
- Markdown notes with images and tables, editable offline and then synced.
- End-to-end encryption, encrypted local cache.
- Password or biometrics on every opening.
- Webapp (online only), plus Android and Windows clients for offline use.
- No database: Markdown files (fewer than 100), encrypted one by one.
- Simple sync, without history: the server refuses a conflicting change and the user decides.

## Documents

- [Comparison of Joplin and its alternatives](docs/comparison.md)
- [Estimate for a custom build: technologies, costs and risks](docs/estimation.md)
- [Architecture: clients, server, vault format, sync, security and deployment](ARCHITECTURE.md)

## Recommendation

No existing solution ticks every box. Self-hosted Standard Notes comes closest, at the cost of a subscription for Markdown with images. A custom build (webapp + Android and Windows clients + encrypted file store, no database, sync conflicts resolved by the user) represents 30 to 50 days for an MVP, 39 to 66 days with biometrics and Joplin import.

## Prototype

A first prototype covers the server and the webapp: creating and unlocking the vault, Markdown notes (reading, editing, deleting), local cache, sync and conflict resolution. The editor has a toolbar (bold, italic, links, link to a note, code, lists, checkboxes, headings, table, date, image) and a side-by-side preview. Images are embedded in the note in base64, downscaled to 1600 px; a note cannot exceed 8 MB. A Windows application (Tauri) wraps the same code with a cache on disk for offline use: `make up` and `make debug` build it when the cross-compiler is installed, and the webapp's unlock screen links to it; it has been built, not yet tried on a PC. An Android application wraps it the same way: `make android-sdk` downloads the tools once (about 3.5 GB, without root), then `make up` and `make debug` build the APK and the unlock screen links to it; it has been tried in an emulator, not yet on a phone. Not yet: biometrics, attachments other than images, drawing, search. HTTPS is not part of this repository: the server only speaks plain HTTP.

### Run

```
make up                     # builds the image and starts the container
```

On first launch, `make up` creates `.env` (user owning the files, port) and the `data` folder. `make` alone lists the other targets: `build`, `debug`, `rootca`, `down`, `logs`, `status`, `test`.

Open <http://localhost:8000> and choose a password: the vault is created on first opening. There is nothing else to remember: access to the server is protected by a token derived from the password.

### From another machine

Browsers only give the webapp access to encryption and to its local storage on a page served from `localhost` or over HTTPS. In production this repository only serves plain HTTP; the two configurations are described in [ARCHITECTURE.md](ARCHITECTURE.md):

- **Local network, for debugging.** One of:
  - self-signed HTTPS, the way that works from a phone: run `make debug` instead of `make up`, then `make rootca` and install `yuzu-debug-root.crt` on the client as a trusted authority, once. Open `https://<server-hostname>:8443`. If the client cannot resolve the hostname, set `YUZU_HTTPS_HOST` in `.env` to the server's IP address: the certificate is only valid for that one name or address;
  - an SSH tunnel: `ssh -N -L 8000:localhost:8000 <server>`, then open `http://localhost:8000`. No browser setting, and nothing travels unprotected;
  - `http://<server-ip>:8000`, after declaring that address as secure in the browser, once:
    - Chrome, Edge (desktop and Android): `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<server-ip>:8000`, relaunch;
    - Firefox: in `about:config`, set `dom.securecontext.allowlist` to `<server-ip>`.

    The notes stay encrypted, but another machine on the same network can read the access token and alter the webapp. Do not expose the server on the Internet this way.
- **Internet server.** HTTPS through a reverse proxy in front of the server. The proxy and its certificate are deployed separately, outside this repository.

### Encrypted files

They are in `./data`, on the host: `vault-key.age` (the vault key, encrypted with the password), `notes/<id>.md.age`, and `auth.json` (what is needed to verify the access token; not needed for decryption). Removing the container or the image does not touch them; backing up the vault amounts to copying this folder.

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

To try the conflict screen, open a note and press **Make a conflict**: it changes the note on the server and on this device. The button shows with `npm run dev` and `make debug`, not in production (`make up`).

- `server/`: file store (FastAPI), no database.
- `web/`: webapp (Svelte, TypeScript). The sync code is in `web/src/lib/sync.ts`.
- `app/`: Windows, Android and Linux applications (Tauri, Rust): `native/` writes the cache and sends the requests, `src-tauri/` is the window, and `src-tauri/gen/android` the Android project around it. `make up` and `make debug` build it; `make app-windows` (for an HTTPS server) and `make app-windows-debug` (plain HTTP) build one variant alone. It needs `rustup target add x86_64-pc-windows-gnu`, once, and the MinGW compiler: if `gcc-mingw-w64-x86-64` is not installed, the Makefile downloads its packages into `app/toolchain`, without root. For Android: `make android-sdk`, once, then `make app-android` (HTTPS server) or `make app-android-debug` (plain HTTP). The APK is signed with `app/android.keystore`, created by the first build with the password `ANDROID_KEYSTORE_PASS` of `.env`: keep a copy of both, Android refuses an update signed with another key. For Linux: `make linux-deps` (with sudo) and `make tauri-cli`, once, then `make app-linux` or `make app-linux-debug`, which give a `tar.gz` of the program and an AppImage.
- `.github/workflows/build.yml`: GitHub Actions runs `make test`, `make image` and the `make app-*` targets on each pull request and version tag, or when started by hand, not on each commit of `main`. The Linux application is built for x86-64 and for 64-bit ARM. The applications are kept as artifacts and put in the image, which `make image` builds for x86-64 and 64-bit ARM (a Raspberry Pi with a 64-bit system). A tag `v*` also publishes the applications as a release and the image on `ghcr.io`. The workflow only installs the tools and calls `make`: what it builds can be built locally the same way.
