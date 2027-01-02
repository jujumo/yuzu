# yuzu

A small vault of Markdown notes, encrypted on your devices and stored on your own server.

![The clients encrypt the notes; the server only stores encrypted files](docs/overview.svg)

- **End-to-end encryption.** Notes are encrypted and decrypted in the client, in the [age](https://age-encryption.org) format. The server never sees the password, the vault key, the titles or the content.
- **No database.** The vault is a folder of encrypted files, one per note: backing it up amounts to copying the folder, and it can be decrypted without yuzu.
- **Clients.** A webapp served by the server (online only), and applications for Windows, Android and Linux that keep an encrypted cache and work offline.
- **Simple sync, without history.** The server refuses a conflicting change and the user decides which version to keep.
- **Single user**, fewer than a hundred notes, Markdown with images and tables.

yuzu is a prototype. Not yet: biometrics, attachments other than images, drawing, search.

**[Download the latest applications](https://github.com/jujumo/yuzu/releases/latest)** (Windows, Android, Linux x86-64 and ARM) · server image: `ghcr.io/jujumo/yuzu`

## Install the server

The image is published for x86-64 and 64-bit ARM (a Raspberry Pi with a 64-bit system; the ARM image has been built, never run). It carries the webapp and the applications, which the unlock screen offers for download.

```yaml
# compose.yaml
services:
  yuzu:
    image: ghcr.io/jujumo/yuzu:latest
    restart: unless-stopped
    user: "1000:1000"            # the owner of ./data: see `id`
    ports:
      - "127.0.0.1:8000:8000"    # for the reverse proxy on the same machine
    volumes:
      - ./data:/data
```

```
mkdir data && docker compose up -d
```

Then:

1. **Put HTTPS in front of it.** The server only speaks plain HTTP, and browsers only give the webapp access to encryption and to its local storage on a page served over HTTPS or from `localhost`. A reverse proxy holds the certificate and forwards every path unchanged to port 8000. The proxy and its certificate are not part of this repository.
2. **Create the vault before opening the server to the Internet.** Open the site and choose a password: the vault is created on first opening, by the first visitor. There is nothing else to remember: access to the server is protected by a token derived from the password.
3. **Install the applications** from the links of the unlock screen, or from the [latest release](https://github.com/jujumo/yuzu/releases/latest). The files named `-debug` accept a plain HTTP server and are for debugging only. At first launch an application asks for the server's address.

To try it on one machine without a proxy, publish the port and open <http://localhost:8000>.

## FAQ

Most problems come from HTTPS: the clients refuse to send a password to a server they cannot trust.

**The webapp opens but does not unlock, at `http://<address>:8000`.**
Browsers only give a page access to encryption and to its private storage over HTTPS or from `localhost`. Put a reverse proxy with a certificate in front of the server, or reach it as `http://localhost:8000` through an SSH tunnel (`ssh -N -L 8000:localhost:8000 <server>`). The other ways, for debugging, are in [From another machine](#from-another-machine).

**An application answers "Plain HTTP is not allowed: the server address must start with https://".**
The applications only accept an HTTPS server. Their `-debug` variants accept plain HTTP, on a local network, for debugging.

**An application answers "Server unreachable: https://…" although the webapp works in a browser.**
The message ends with the reason. Usually the device does not trust the certificate: it is self-signed, or the proxy does not send the intermediate certificates. Use a certificate from a public authority, such as Let's Encrypt. The Android application ignores the authorities installed by the user; the Windows and Linux applications trust those of the system. Also check the port, when it is not 443: type `https://host:port`.

**"There is no yuzu server at this address."**
Something answered, but not yuzu: the address is another site's, or the proxy does not forward every path unchanged (the clients call `/api/…`).

**"Too many attempts: try again in a minute."**
The server refuses more than 10 rejected passwords per minute and per address. Behind a reverse proxy every client shares the proxy's address, so one device with a wrong password locks the others out for a minute.

**"wrong password", and the password is lost.**
There is no recovery: the password is what decrypts the vault key, and the server does not know it.

**The status says "Server unreachable".**
An application keeps working: the notes stay editable, the changes are marked pending and sent at the next sync. The time shown is that of the last successful sync. "Server unreachable, and no local copy of the vault on this device" means this device never unlocked the vault: the first time needs the server.

**The server offers to create a vault although one exists.**
It does not find `vault-key.age`: check that `./data` is the folder that holds it, and that it belongs to the user given by `user:` in `compose.yaml`. Do not create a new vault over the old one.

**Android refuses to install an update.**
Android refuses an application signed with another key than the one installed, for instance a build of your own over a released one. Sync, uninstall, then install.

## The encrypted files

They are in `./data`, on the host: `vault-key.age` (the vault key, encrypted with the password), `notes/<id>.md.age`, and `auth.json` (what is needed to verify the access token; not needed for decryption). Removing the container or the image does not touch them.

To decrypt everything without yuzu:

```
tools/decrypt.sh data decrypted-notes
```

## Compared with the alternatives

yuzu exists because no tool ticked every box of one person's list: self-hosted, offline, end-to-end encrypted down to the local cache, plain Markdown, a lock on every opening, a webapp. The tools below are all more mature and do more.

| | Strong points | Weak points |
|---|---|---|
| **yuzu** | Local cache encrypted like the rest; vault in an open format, readable without yuzu; a single small container, no database | Prototype, one maintainer, not audited; single user, under a hundred notes; no search, tags, history or biometrics; applications updated by hand; no iOS or macOS |
| **Joplin** | Mature, large community, plugins, history, every platform | Local database in plaintext: encryption only covers sync; no lock on PC; webapp in beta |
| **Standard Notes** | The most complete: encrypted everywhere, lock, webapp, self-hostable | Markdown with images is a paid feature, also when self-hosting |
| **Notesnook** | Encrypted, polished applications, webapp | Rich text rather than Markdown; self-hosted server in beta and heavy (MongoDB, MinIO); app lock in the paid plan |
| **Obsidian + LiveSync** | The best Markdown editor, huge plugin ecosystem | Plaintext files on every device; no webapp; proprietary; needs CouchDB |
| **Trilium** | Rich knowledge base, good web interface | Not end-to-end: the server decrypts; offline on PC only; rich text |

As of December 2026, and partly from secondary sources: the details, three more tools and the sources are in [docs/comparison.md](docs/comparison.md).

## Documents

- [Architecture](ARCHITECTURE.md): clients, server, vault format, sync, security, deployment, technologies and known limits
- [Comparison with Joplin and its alternatives](docs/comparison.md)

## Build from the sources

```
make up                     # builds the image and starts the container
```

On first launch, `make up` creates `.env` (user owning the files, port) and the `data` folder, then serves <http://localhost:8000>. `make` alone lists the other targets, such as `debug`, `apps`, `image`, `down`, `logs` and `test`.

Docker is the only tool the build needs. The `Dockerfile` builds the webapp, the server and the Windows, Android and Linux applications, each in a stage of its own, and the image only keeps the server and what it serves: the unlock screen links to the applications. The first `make up` downloads the tools of the applications and compiles them: about ten minutes on a 16-core machine, and 13 GB of Docker storage. The next ones only redo what changed. `make up APPS=` builds the server alone, and `make up APPS="windows linux"` with these applications only.

The editor has a toolbar (bold, italic, links, link to a note, code, lists, checkboxes, headings, table, date, image) and a side-by-side preview. Images are embedded in the note in base64, downscaled to 1600 px; a note cannot exceed 8 MB.

### From another machine

From another machine the webapp needs HTTPS, or a setting on the client. The two configurations are described in [ARCHITECTURE.md](ARCHITECTURE.md):

- **Local network, for debugging.** One of:
  - self-signed HTTPS, the way that works from a phone: run `make debug` instead of `make up`, then `make rootca` and install `yuzu-debug-root.crt` on the client as a trusted authority, once. Open `https://<server-hostname>:8443`. If the client cannot resolve the hostname, set `YUZU_HTTPS_HOST` in `.env` to the server's IP address: the certificate is only valid for that one name or address;
  - an SSH tunnel: `ssh -N -L 8000:localhost:8000 <server>`, then open `http://localhost:8000`. No browser setting, and nothing travels unprotected;
  - `http://<server-ip>:8000`, after declaring that address as secure in the browser, once:
    - Chrome, Edge (desktop and Android): `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<server-ip>:8000`, relaunch;
    - Firefox: in `about:config`, set `dom.securecontext.allowlist` to `<server-ip>`.

    The notes stay encrypted, but another machine on the same network can read the access token and alter the webapp. Do not expose the server on the Internet this way.
- **Internet server.** HTTPS through a reverse proxy in front of the server. The proxy and its certificate are deployed separately, outside this repository.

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
- `app/`: Windows, Android and Linux applications (Tauri, Rust): `native/` writes the cache and sends the requests, `src-tauri/` is the window, and `src-tauri/gen/android` the Android project around it. Docker builds them, each in two variants: for an HTTPS server, and "debug", which also accepts plain HTTP. `make up` and `make debug` put them in the image; `make apps` copies them to `app/dist`, and `make app-windows`, `make app-android` or `make app-linux` one alone. Their tools are in the `Dockerfile`, not on the machine: Rust, MinGW, the Android SDK and NDK, and WebKitGTK on Ubuntu 24.04. The APK is signed with `app/android.keystore`, created by the first build with the password `ANDROID_KEYSTORE_PASS` of `.env`: keep a copy of both, Android refuses an update signed with another key. Without a password, it is signed with a throwaway key. The Linux application, a `tar.gz` of the program and an AppImage, is for the architecture of the machine that builds it.
- `.github/workflows/build.yml`: GitHub Actions runs `make test`, `make image` and the `make app-*` targets on each pull request and version tag, or when started by hand, not on each commit of `main`. The Linux application is built for x86-64 and for 64-bit ARM. The applications are kept as artifacts and put in the image, which `make image` builds for x86-64 and 64-bit ARM (a Raspberry Pi with a 64-bit system). A tag `v*` also publishes the applications as a release and the image as `ghcr.io/jujumo/yuzu`, tagged with the version and `latest`. The workflow only installs the tools and calls `make`: what it builds can be built locally the same way.
