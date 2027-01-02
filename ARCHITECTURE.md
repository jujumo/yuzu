# Architecture

Yuzu is a vault of Markdown notes encrypted on the client. This document first describes what is common to every client, then what is specific to each one: the webapp, the Android client and the Windows client, which the Linux client follows.

The technologies, the reasons behind the main choices and the known limits are at the [end of this document](#technologies). For the existing tools yuzu was compared with, see [docs/comparison.md](docs/comparison.md).

Status: the server, the webapp and the Windows, Android and Linux clients exist as a prototype. The server is published as a Docker image, `ghcr.io/jujumo/yuzu`, for x86-64 and 64-bit ARM, which carries the webapp and the applications. In production this repository only serves plain HTTP: HTTPS comes from a reverse proxy deployed separately. For debugging on the local network, `make debug` adds HTTPS with a self-signed authority.

## Common architecture

The server is a plain store of encrypted files. It is authoritative; each client keeps a cache of it. All encryption and decryption happens in the client: the password and the vault key never leave it. This holds for every client and every deployment.

There is no database, on either the client or the server: the vault is a set of Markdown files (fewer than 100 notes) and attachments, encrypted one by one.

A client is made of a **shared core**, the same TypeScript code everywhere, wrapped in a **shell** that differs per platform.

```
 Client (webapp or application)                     Server (Docker)
┌─────────────────────────────────────┐            ┌──────────────────────────────┐
│ Shell (differs per client)          │            │ yuzu_server (FastAPI)        │
│  · where the code comes from        │            │  · /api: stores and returns  │
│  · where the cache is stored        │            │    encrypted files           │
│  · biometric unlock                 │            │  · checks the access token   │
├─────────────────────────────────────┤            │  · serves the webapp files   │
│ Shared core (same code everywhere)  │            │    (used by the webapp only) │
│                                     │            │                              │
│ Editor + preview                    │            │ ./data                       │
│      │ ▲              plaintext     │            │  ├─ auth.json                │
│      ▼ │                            │            │  ├─ vault-key.age            │
│ Vault: age encrypt / decrypt        │  HTTP(S)   │  └─ notes/<id>.md.age        │
│  (vault key in memory only)         │ ◄────────► │                              │
│      │ ▲              ciphertext    │ ciphertext │                              │
│      ▼ │                            │  + token   │                              │
│ Cache: encrypted files,             │            │                              │
│  base version, "pending" mark       │            │                              │
│      │ ▲                            │            │                              │
│      ▼ │                            │            │                              │
│ Sync + HTTP client                  │            │                              │
└─────────────────────────────────────┘            └──────────────────────────────┘
```

What each side holds:

**Client**:

 * the password (while typing it),
 *  the vault key (in memory, until locking or closing),
 * the notes in plaintext (in memory),
 * and a cache of encrypted files.

**Server**:

 * `vault-key.age` (the vault key, encrypted with the password),
 * one encrypted file per note,
 * and `auth.json` (a salt and the hash of the access token).

The server sees how many files there are and how big they are. It sees neither the password, nor the vault key, nor titles, nor content.

### Vault format

- **One encrypted file per note and per attachment**, named with a random identifier. A note's title and tags are in its YAML header, and therefore encrypted with it.
- **`notes/<id>.md.age`**: each note is encrypted for the vault key, an age X25519 key.
- **`vault-key.age`**: the vault key, encrypted with the password (scrypt). A new device only needs this file and the password.
- **File version**: the SHA-256 hash of its encrypted content, computed by the server. Nothing else to store.

No history is kept: the server only holds the latest version of each file.

**Durability.** The encrypted files are in a host folder mounted into the container: they outlive the server. They can be read without yuzu, using the `age` CLI:

```
age -d -o key.txt vault-key.age         # asks for the password
age -d -i key.txt notes/<id>.md.age     # prints the decrypted note
```

`tools/decrypt.sh` does the same for the whole vault.

The client caches the encrypted files and, for each one :

- the server version it is based on and
- a "pending" mark if it was changed locally.

The note list and search work by decrypting the cache in memory: with fewer than 100 files, no index is needed. An export produces a folder of plaintext `.md` files.

### Protocol

Every client speaks the same HTTP API.

```
Client                                                   Server
   │  GET /api/auth                                         │
   │ ◄─────────── salt ──────────────────────────────────── │
   │                                                        │
   │  token = scrypt(password, salt)                        │
   │                                                        │
   │  GET /api/vault-key         [token]                    │
   │ ◄─────────── vault-key.age ─────────────────────────── │  compares sha256(token)
   │                                                        │  with auth.json
   │  vault key = decrypt(vault-key.age, password)          │
   │                                                        │
   │  GET /api/files             [token]                    │
   │ ◄─────────── ids and versions ──────────────────────── │
   │  GET /api/files/<id>        [token]                    │
   │ ◄─────────── encrypted note ────────────────────────── │
   │                                                        │
   │  decrypt, edit, encrypt                                │
   │                                                        │
   │  PUT /api/files/<id>        [token, If-Match: base]    │
   │ ◄─────────── 200 new version, or 412 conflict ──────── │
```

- **Two secrets from one password.** The access token and the vault key are both derived from the password, with different salts. The token lets the server refuse strangers; it says nothing about the vault key.
- **Versions.** A file's version is the SHA-256 hash of its encrypted content. Every write names the version it is based on; if the server has moved on, it answers `412` and the user chooses which version to keep. The server merges nothing. The rules are detailed in [Synchronization](#synchronization).
- **Cache.** Each client keeps the encrypted files locally, with a "pending" mark on changes that have not reached the server yet. The cache never contains plaintext.

### Synchronization

**Server.** It applies changes in the order they arrive. Each write or deletion states the version it is based on. If that is no longer the current version, the server refuses and returns a conflict error; it will keep refusing until the client sends a change based on the current version. The server merges nothing.

**Client, on opening.** It updates its cache:

1. request the list of files and their versions;
2. send the pending changes, with the conflict handling described below;
3. download the files whose version has changed, and drop from the cache those that are gone from the server.

If the server is unreachable, the Android and Windows clients keep the last known version. The webapp cannot open without the server.

**Client, on editing.** Notes open in reading mode. Switching to editing mode allows the note to be changed. As soon as editing is finished:

1. the note is saved to the cache and marked "pending";
2. the client sends it to the server;
3. if the server accepts, the mark is cleared;
4. if the server is unreachable, sending is postponed until the application is next opened;
5. if the server returns a conflict, the client asks the user what to do.

**Conflict.** The client downloads the server version and shows the differences between the two versions, in an editor holding my version. The comparison is made on the client, between these two versions only: no common ancestor is kept, so nothing is merged automatically. The choices are:

- **merge**: for each difference the user picks my text or the server's, or rewrites the passage; the result is sent, based on the server's current version, and replaces it. If the server has changed again meanwhile, the question is asked again with the new server version;
- **keep my version**: it is sent again, based on the server's current version, and replaces it;
- **keep the server version**: the local change is discarded;
- **keep both**: my version becomes a new note, and the original note takes the server version. The user can then reconcile them by hand.

Until the user has chosen, the note stays "pending" and the question is asked again on the next opening. Deletions follow the same rule: a note changed on one side and deleted on the other triggers the same question, without the merge since there is nothing to compare.

Opening the application (● = local client action):

```
User                Client (encrypted cache)                   Server
    │                          │                                  │
    │ opens and unlocks        │                                  │
    │─────────────────────────►│ GET /files                       │
    │                          │─────────────────────────────────►│
    │                          │                                  │
    │                          ╞═ if server reachable ════════════╡
    │                          │ list (id, version)               │
    │                          │◄─────────────────────────────────│
    │                          │ ● sends pending changes          │
    │                          │   (see end of editing)           │
    │                          │ GET files whose version          │
    │                          │ has changed                      │
    │                          │─────────────────────────────────►│
    │                          │ encrypted files                  │
    │                          │◄─────────────────────────────────│
    │                          │ ● updates the cache              │
    │                          │                                  │
    │                          ╞═ if server unreachable ══════════╡
    │                          │ ● keeps the last known           │
    │                          │   version                        │
    │                          │                                  │
```

End of editing:

```
User                Client (encrypted cache)                   Server
    │                          │                                  │
    │ edits, then finishes     │                                  │
    │─────────────────────────►│ ● saves to the cache,            │
    │                          │   marks as "pending"             │
    │                          │ PUT /files/id                    │
    │                          │ If-Match: base version           │
    │                          │─────────────────────────────────►│
    │                          │                                  │
    │                          ╞═ if base version is current ═════╡
    │                          │ 200 + new version                │
    │                          │◄─────────────────────────────────│
    │                          │ ● clears the mark                │
    │                          │                                  │
    │                          ╞═ if the note has changed ════════╡
    │                          │ 412 conflict                     │
    │                          │◄─────────────────────────────────│
    │                          │ GET /files/id                    │
    │                          │─────────────────────────────────►│
    │                          │ server version                   │
    │                          │◄─────────────────────────────────│
    │ what to do?              │                                  │
    │◄─────────────────────────│                                  │
    │ my version, the          │                                  │
    │ server's, or both        │                                  │
    │─────────────────────────►│ PUT /files/id (*)                │
    │                          │ If-Match: server version         │
    │                          │─────────────────────────────────►│
    │                          │ 200 + new version                │
    │                          │◄─────────────────────────────────│
    │                          │ ● clears the mark                │
    │                          │                                  │
    │                          ╞═ if server unreachable ══════════╡
    │                          │ ● stays "pending" until          │
    │                          │   the next opening               │
    │                          │                                  │
```

(*) With "the server's", nothing is sent: the local change is discarded. With "both", my version is sent as a new note.

### Server

- **Operations.** With a token: list the files with their version, read a file, write a file conditionally (`If-Match`, or `If-None-Match: *` when creating), delete conditionally, read `vault-key.age`; without a token: read the salt and create the vault (only once).
- **Storage.** The data are files in a host folder mounted into the container (bind volume), written atomically (temporary file, then rename) under a lock, which guarantees the order of arrival. Backing up the vault amounts to copying the folder.
- **Access.** The user only has to remember the password: the client derives an access token from it (scrypt, with a salt specific to the server), and the server only keeps its hash in `auth.json`. This salt is distinct from the one in `vault-key.age`, so the token reveals nothing about the vault key. Without a valid token, the server only gives out the salt: nothing that allows passwords to be tested offline. It limits attempts to 10 per minute per address.

## Deployment configurations

In production, this repository only provides the server, in plain HTTP: HTTPS is added in front of it by a reverse proxy, deployed and documented separately. For debugging, it can also add HTTPS on the local network. The server and the clients' code are the same in both configurations below; only what sits between them changes.

### a) Local network, for debugging

Status: `make up` serves plain HTTP; `make debug` adds HTTPS on top.

```
 Client                         Server machine (Docker Compose)
┌──────────────┐               ┌──────────────────────────────┐
│ webapp,      │  plain HTTP   │ ┌─────────────┐              │
│ Android or   │ ◄───────────► │ │ yuzu_server │              │
│ Windows      │   port 8000   │ └─────────────┘              │
└──────────────┘               └──────────────────────────────┘
```

- No certificate, no reverse proxy. The address is `http://<server-ip>:8000`.
- The notes are still encrypted by the client. What is exposed to another machine on the same network: the access token, and the webapp code on its way to the browser, which could be altered to steal the password.
- This is acceptable on a home network for debugging. It must never be exposed on the Internet.
- Each client needs a setting to accept plain HTTP; see its section below.

`make debug` starts the same server plus Caddy (`compose.debug.yaml`, `debug/Caddyfile`), for the clients that cannot work over plain HTTP, such as a phone:

```
 Client                         Server machine (Docker Compose)
┌──────────────┐               ┌────────────────────────────────────────────────┐
│ webapp,      │  HTTPS (TLS)  │ ┌─────────────────┐   HTTP     ┌─────────────┐ │
│ Android or   │ ◄───────────► │ │ Caddy, with its │ ◄────────► │ yuzu_server │ │
│ Windows      │   port 8443   │ │ own authority   │ port 8000  │             │ │
└──────────────┘               │ └─────────────────┘            └─────────────┘ │
 trusts Caddy's                └────────────────────────────────────────────────┘
 root certificate
```

- **The certificate.** No public authority signs for a private address. Caddy creates its own authority (a root certificate, valid 10 years) and uses it to sign a certificate for `YUZU_HTTPS_HOST`, the name or IP address the clients type: the machine's hostname, unless `.env` sets another. The certificate is valid for that one only. That certificate lasts 12 hours and Caddy renews it on its own.
- **On each client, once.** `make rootca` exports the root certificate to `yuzu-debug-root.crt`; installing it on a client makes it trust what Caddy signs. No other setting is needed, and the traffic is encrypted.
- **The root key.** It stays in the `caddy_data` Docker volume. Whoever holds it can impersonate any site to the clients that trust the root: remove the root from a client that no longer needs it.
- **Limits.** Every request reaches the server from Caddy's address, so the limit on rejected tokens is shared by all clients. Port 8000 stays published in plain HTTP. This is for debugging only.

### b) Internet server, behind an HTTPS reverse proxy

Status: the server comes from the published image (the [README](README.md) gives a `compose.yaml`); the reverse proxy is outside this repository.

```
 Client                         Server machine
┌──────────────┐               ┌────────────────────────────────────────────────┐
│ webapp,      │  HTTPS (TLS)  │ ┌─────────────────┐   HTTP     ┌─────────────┐ │
│ Android or   │ ◄───────────► │ │ reverse proxy   │ ◄────────► │ yuzu_server │ │
│ Windows      │   port 443    │ │ holds the cert  │ port 8000  │             │ │
└──────────────┘               │ │ (not in this    │ (internal) └─────────────┘ │
                               │ │  repository)    │                            │
                               │ └─────────────────┘                            │
                               └────────────────────────────────────────────────┘
```

- **The server does not speak HTTPS.** A reverse proxy stands in front of it, holds the certificate, and forwards the requests in plain HTTP. Only the proxy is reachable from outside; port 8000 is not.
- **What the server expects from the proxy.** Every path forwarded unchanged to port 8000, a certificate signed by an authority the clients already trust (so that no client needs any setting), and the real client address in a header.
- **Real client address.** The server limits rejected tokens to 10 per minute per address. Behind a proxy, every request comes from the proxy: the server must read the real address from the header the proxy adds, otherwise one attacker would lock everyone out. This is not done yet.
- **Before opening the ports.** Create the vault first: creation is open to the first visitor.

In this configuration a note is protected twice on the network: by the HTTPS tunnel, and by its own encryption, which only the client can undo.

## Security principles

- Password → scrypt → decrypts `vault-key.age`, which contains the (random) vault key. Changing the password only re-encrypts this file.
- Each note is encrypted for the vault key (X25519, then ChaCha20-Poly1305 with a per-file key).
- The local cache only contains encrypted data. The vault key only lives in memory and disappears on locking, on closing or after inactivity.
- Biometrics: on Android, the vault key is encrypted with a Keystore key unlocked by fingerprint; on Windows, with a secret protected by Windows Hello. The webapp has no biometrics. The password remains the fallback.
- On Android and Windows, the code is in the application: the server cannot replace it.
- Transport: HTTPS on the Internet, provided by a reverse proxy outside this repository. Plain HTTP is only for debugging on the local network.

### Who can read what

- **Someone listening on the network**
  - a) the access token and encrypted files; they can also alter the webapp code. Nothing through an SSH tunnel.
  - b) nothing.
- **The reverse proxy and the server**: the access token and encrypted files. Never the password, the vault key or the plaintext.
- **Someone who steals `./data` or a client's cache**: encrypted files only. They still need the password.

## What differs per client

- **Where the code comes from**
  - Webapp: downloaded from the server at each visit.
  - Android, Windows: bundled in the installed application.
- **Offline use**
  - Webapp: no. It needs the server to load.
  - Android, Windows: yes. The vault opens and notes can be edited without the server; changes stay pending until the next sync.
- **Cache location**
  - Webapp: the browser's private storage (OPFS).
  - Android: the application's private folder.
  - Windows: the application's data folder (`%LOCALAPPDATA%\yuzu.notes\vault`).
- **Server address**
  - Webapp: the address the page was loaded from, shown on the unlock screen.
  - Android, Windows: typed on the unlock screen at first launch, then remembered once the vault is unlocked; "Change" replaces it. If the new server has another vault, the application asks before discarding changes that were never synced.
  - The kind of client is fixed at build time: `npm run build` for the webapp, `npm run build:app` for the applications (add `-- --mode debug` to accept plain HTTP).
- **Build shown**
  - All: the unlock screen shows the build the client was made from: the last version tag, then the number of commits since and the commit (`v0.1.1-4-g6fdace3`), then `-dirty` when built with uncommitted changes. The Makefile passes it as `VITE_VERSION`; without it (`npm run dev`), the screen shows `dev`.
- **Plain HTTP on the local network (configuration a)**
  - Webapp: a browser setting declares the server's address as secure, or an SSH tunnel to `localhost`.
  - Android, Windows: allowed in debug builds only.
- **Self-signed HTTPS on the local network (`make debug`)**
  - Webapp: Caddy's root certificate installed in the browser or the system.
  - Windows: Caddy's root certificate installed in the system.
  - Android: the debug build only, which takes the certificate without checking it. The other build ignores the certificates installed on the phone and refuses it.
- **Biometric unlock**
  - Webapp: none, password only.
  - Android: fingerprint, through the Keystore.
  - Windows: Windows Hello.

## Webapp

Status: exists as a prototype.

The browser downloads the webapp from the server, then runs the shared core. Nothing is installed.

### Why HTTPS matters more here

- The **webapp code** is sent by the server at each visit. Whoever can alter it on the way can make it send the password elsewhere. HTTPS prevents this.
- Browsers enforce it: the encryption functions and the private storage the webapp uses are only available on a "secure" page, meaning one served over HTTPS or from `localhost`. On plain HTTP from another machine, unlocking fails.

### Configuration a): reaching the server from another machine

On the server machine itself, `http://localhost:8000` works with no setting. From another machine, one of:

- **Self-signed HTTPS.** Start the server with `make debug`, install `yuzu-debug-root.crt` on the client (`make rootca`), then open `https://<YUZU_HTTPS_HOST>:8443`. This is the only way that needs neither a cable nor SSH access, hence the one for a phone.
  - Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate. Chrome then trusts it. Firefox ignores it unless "Use third party CA certificates" is enabled in its secret settings (Settings → About Firefox, five taps on the logo). Without the root, Firefox still works after "accept the risk", but the exception must be accepted again each time Caddy renews its certificate, and nothing then proves that the server is the right one.
  - Windows: double-click the file, install it in "Trusted Root Certification Authorities".
  - Linux: Chrome in `chrome://certificate-manager`, Firefox in Settings → Certificates → Authorities.
- **SSH tunnel.** Run `ssh -N -L 8000:localhost:8000 <server>`, then open `http://localhost:8000`. The browser sees `localhost` and needs no setting, and SSH encrypts everything on the network.
- **Android phone on USB.** With the server or the tunnel above listening on the development machine, run `adb reverse tcp:8000 tcp:8000`, then open `http://localhost:8000` in the phone's browser. USB debugging must be enabled.
- **Browser setting.** Without SSH access, the browser must be told once to treat the server's address as secure:
  - Chrome, Edge (desktop and Android): `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<server-ip>:8000`, relaunch.
  - Firefox: in `about:config`, set `dom.securecontext.allowlist` to `<server-ip>`.

  This only unlocks the browser functions; it encrypts nothing on the network.

### Configuration b): a request, end to end

```
Browser                              Reverse proxy                 yuzu_server
   │ 1. hello, I want <domain>         │                                │
   │ ────────────────────────────────► │                                │
   │ 2. here is my certificate         │                                │
   │ ◄──────────────────────────────── │                                │
   │                                   │                                │
   │ 3. signed by an authority I trust? yes                             │
   │                                   │                                │
   │ 4. both sides agree on a session key                               │
   │ ◄═══════ encrypted tunnel ══════► │                                │
   │                                   │                                │
   │ 5. GET /  (the webapp code)       │ 6. same request, plain HTTP    │
   │ ════════════════════════════════► │ ─────────────────────────────► │
   │ ◄════════════════════════════════ │ ◄───────────────────────────── │
   │                                   │                                │
   │ 7. GET /api/files/<id> [token]    │                                │
   │ ════════════════════════════════► │ ─────────────────────────────► │
   │ 8. encrypted note                 │                                │
   │ ◄════════════════════════════════ │ ◄───────────────────────────── │
   │                                   │                                │
   │ 9. decrypt the note with the vault key                             │
```

### Specifics

- **No offline mode, no service worker.** The cache (OPFS) is still useful: it keeps pending changes if the server becomes unreachable while the page is open, and avoids downloading unchanged notes again.
- **Trust in the server.** A compromised server can serve a modified webapp that steals the password. HTTPS does not prevent this; the native clients do.

## Android client

Status: prototype, without biometrics. It has been tried in an emulator (Android 16), not yet on a phone.

Same shell as the Windows client: [Tauri](https://tauri.app). The shared core is bundled in an APK and runs in the webview that Android provides, next to the same Rust code, which writes the cache and sends the requests. The code is in `app/`; the Android project that wraps it is in `app/src-tauri/gen/android`.

```
 Android device                                     Server machine
┌─────────────────────────────────────┐
│ Yuzu app (APK)                      │
│ ┌─────────────────────────────────┐ │
│ │ Webview: shared core, bundled   │ │
│ └──────┬───────────────────┬──────┘ │
│  cache │ files             │ HTTP   │
│ ┌──────▼───────────────────▼──────┐ │            a) ┌─────────────┐
│ │ Rust: writes the cache,         │ │   HTTP(S)     │ yuzu_server │
│ │  sends the requests             │ │ ◄────────►    └─────────────┘
│ └──────┬──────────────────────────┘ │ /api only  b) ┌───────┐   ┌─────────────┐
│ Private folder: cache of encrypted  │               │ proxy │ ◄►│ yuzu_server │
│  files, including vault-key.age     │               └───────┘   └─────────────┘
│ Keystore: key unlocked by           │
│  fingerprint (not done yet)         │
└─────────────────────────────────────┘
```

- **Build.** `make app-android` builds `app/dist/yuzu-android.apk` and `app/dist/yuzu-android-debug.apk`, the variant that accepts plain HTTP; `make up` and `make debug` build both too, into the image. Docker does the build: the `Dockerfile` holds what it needs (a JDK, the Android SDK and NDK, about 3.5 GB, and the Tauri CLI), and building it accepts the Android SDK licenses. These tools only exist for x86-64 machines. The APK is for arm64 phones, Android 7 or later.
- **Signature.** Android only installs a signed application, and only updates one signed with the same key. The first build creates that key in `app/android.keystore`, protected by the password `ANDROID_KEYSTORE_PASS` of `.env`; neither is in the repository: keep a copy of both. GitHub Actions signs with the same key, held as secrets of its `release` environment, on `main` and on version tags only; elsewhere, with a throwaway key. With another key, the application must be uninstalled before the new one is installed, which loses the changes that were not synced.
- **Download.** As for Windows: the server serves the APK under `/download` and the webapp's unlock screen links to it. The page offers both variants when the server has them: behind the self-signed certificate of `make debug`, only the debug build reaches the server (see configuration a). Android asks to allow installing from the browser, the first time.
- **Code.** It is in the APK: the server cannot replace it. Updates come from a new APK.
- **Offline.** `vault-key.age` and the notes are in the cache, so the vault opens without the server. Sync runs when the server is reachable again.
- **Cache.** Stored in the application's private folder, written by the same code as on Windows. Android does not evict it, unlike a browser's storage; uninstalling the application removes it.
- **Requests from another origin.** As on Windows, the Rust side sends them: the server needs no change.
- **Local network.** Since Android 17, an application needs the user's permission to reach the machines of the local network (`ACCESS_LOCAL_NETWORK`); without it, connecting to a server there times out. The application asks for it on opening. A server on the Internet does not need it.
- **Configuration a).** The debug build accepts plain HTTP: `http://<server-ip>:8000`. Neither build trusts the authorities installed on the phone: certificates are checked against a list of public authorities built in the application, because the Rust side cannot read Android's own list. The debug build therefore does not check the certificate at all: it reaches the self-signed HTTPS of `make debug` (`https://<YUZU_HTTPS_HOST>:8443`) with nothing installed on the phone. This is no weaker than the plain HTTP it already accepts, and no stronger: another machine on the network can pose as the server and read the access token, not the notes. The other build refuses such a certificate.
- **Configuration b).** Nothing specific, as long as the proxy's certificate is signed by a public authority. Not tried yet.
- **Bytes between the webview and Rust.** An Android webview cannot hand a raw body to the application: bytes travel as JSON arrays of numbers, several times their size. Fine for notes of a few kilobytes; slow for a note close to the 8 MB limit.
- **Screen.** The interface is the webapp's, not designed for a phone: it is usable, with small buttons, and a note's title is cut short when the bar above it is full.
- **Biometrics.** Planned: the vault key stored encrypted with a Keystore key that the fingerprint unlocks. The password remains the fallback.

## Windows client

Status: prototype, without biometrics and without an installer. It has been built, not yet tried on a PC.

Same principle and same shell as Android: the shared core is bundled in an installed application. The shell is [Tauri](https://tauri.app): the shared core runs in the webview that Windows provides (WebView2), next to a small Rust program that does what a webview cannot. The code is in `app/`.

```
 Windows PC                                         Server machine
┌─────────────────────────────────────┐
│ Yuzu app (yuzu.exe)                 │
│ ┌─────────────────────────────────┐ │
│ │ Webview: shared core, bundled   │ │
│ └──────┬───────────────────┬──────┘ │
│  cache │ files             │ HTTP   │
│ ┌──────▼───────────────────▼──────┐ │            a) ┌─────────────┐
│ │ Rust: writes the cache,         │ │   HTTP(S)     │ yuzu_server │
│ │  sends the requests             │ │ ◄────────►    └─────────────┘
│ └──────┬──────────────────────────┘ │ /api only  b) ┌───────┐   ┌─────────────┐
│ App data folder: cache of encrypted │               │ proxy │ ◄►│ yuzu_server │
│  files, including vault-key.age     │               └───────┘   └─────────────┘
│ Windows Hello: biometric unlock     │
│  (not done yet)                     │
└─────────────────────────────────────┘
```

- **Build.** `make app-windows` cross-compiles the application in Docker, with MinGW, into `app/dist/yuzu-windows.zip`: `yuzu.exe` and `WebView2Loader.dll`, to keep together. `app/dist/yuzu-windows-debug.zip` is the variant that accepts plain HTTP. WebView2 is part of Windows 11 and of an up-to-date Windows 10.
- **Download.** The server serves the zips under `/download`. The webapp's unlock screen lists the applications the server has, each with the icon of its system and a link to each build that is there: the regular one, and the plain HTTP one under the name "debug". The Docker image carries the applications: the `Dockerfile` builds them in stages of their own and the image only keeps their files, so a server deployed from the image alone offers them with nothing else to copy. The published image leaves the plain HTTP builds out; the image of `make up` and `make debug` has them. An application downloaded this way is only as trustworthy as the server it came from; once installed, the server can no longer replace it.
- **Cache.** The webview never touches the disk: it hands each encrypted file to the Rust side (`app/native/src/store.rs`), which writes it to a temporary file, flushes it to the disk, then renames it over the previous version. After a crash or a power cut a file holds its previous content or the new one, never a part of it. The server address and the token's salt are stored the same way, in `settings.json`. Windows does not evict this folder; uninstalling by hand, or losing the PC, loses the changes that were not synced yet.
- **Requests from another origin.** The application's pages do not come from the server, so the webview may not call it. The requests are sent by the Rust side instead (`app/native/src/http.rs`), which only accepts the `/api/` paths, over HTTPS unless the build is a debug one. The server needs no change.
- **Certificates.** They are checked against the authorities Windows trusts: with `make debug`, install Caddy's root certificate in "Trusted Root Certification Authorities", as for the webapp.

- **Code, offline, cache.** As on Android: code in the application, vault usable without the server, cache in the application's data folder.
- **Configurations a) and b).** As on Android: plain HTTP in debug builds only, nothing specific over HTTPS.
- **Biometrics.** Not done yet. Windows Hello will protect a secret that decrypts the vault key. The password remains the fallback.
- **Open points.** An installer, biometrics, and a draft saved while typing.
- **Linux.** The same shell, built for the architecture of the machine that builds it: `make app-linux` gives `app/dist/yuzu-linux.tar.gz`, the program alone, which uses the WebKitGTK installed on the machine, and `app/dist/yuzu-linux.AppImage`, which carries its own, plus their `-debug` variants, which accept plain HTTP. Built on a 64-bit ARM machine, the files are named `yuzu-linux-arm64` instead: GitHub Actions builds both architectures, and a server that has both offers both. They are built in Docker on Ubuntu 24.04, whatever the machine runs, and run on that version of the distribution or a later one. The webapp links to them like the others. Certificates are checked against the authorities the system trusts. It has been built, not yet used day to day; the ARM build has never been run.

## Technologies

All open source.

| Component | Choice | License |
|---|---|---|
| Client | TypeScript, Svelte, Vite | MIT |
| Editor | CodeMirror 6 | MIT |
| Markdown rendering | markdown-it (GFM tables) + DOMPurify | MIT / Apache-2.0 |
| Encryption | age format (X25519, scrypt, ChaCha20-Poly1305) through `age-encryption` | BSD-3-Clause |
| Webapp local storage | OPFS (Origin Private File System) | W3C standard |
| Windows, Android and Linux shells | Tauri 2 (system webview + Rust) | MIT / Apache-2.0 |
| Server | Python, FastAPI, file system | MIT |
| Tests | Vitest, pytest | MIT |
| Build | Docker, one `Dockerfile` in stages: the tools build the applications and stay out of the image | Apache-2.0 |
| Deployment | Docker image; on the Internet, behind an HTTPS reverse proxy kept outside this repository | Apache-2.0 |

### Why files encrypted one by one, not a VeraCrypt-style container

- VeraCrypt only exists on Windows, Linux and macOS. There is no official Android client (only third-party applications such as EDS), and nothing usable from a browser. Mounting requires a driver or administrator rights.
- A container is one big file: any change alters the whole of it. Two devices modified offline produce a conflict on the entire vault, instead of on a single note.

File-by-file encryption (the approach of Cryptomator or gocryptfs) gives the same protection at rest, works everywhere and syncs note by note. The format is that of [age](https://age-encryption.org): open, specified, with several free implementations (age in Go, rage in Rust, typage in TypeScript), so the vault can be read without yuzu.

## Known limits

- **No history.** Choosing "keep my version" or "keep the server version" in a conflict destroys the other version. The only safety net is the backup of the server folder; schedule it.
- **More frequent conflicts if a client stays open.** The cache is only refreshed on opening and on sync: a tab left open for several days edits an outdated version. The conflict is detected and nothing is lost, but it has to be resolved by hand.
- **Lost password = lost data.** Nothing recovers the vault key without the password; there is no recovery key.
- **Open vault creation.** As long as no vault exists, the first person to reach the server can create it. Create the vault before exposing the server.
- **Trust in the served JavaScript.** The webapp runs the code the server sends: a compromised server can steal the password. Self-hosting reduces this risk without eliminating it; the applications do not have it.
- **Webapp on plain HTTP.** Outside `localhost`, browsers refuse the webapp access to encryption and local storage without HTTPS. The ways around it, for debugging, are in [Configuration a)](#configuration-a-reaching-the-server-from-another-machine).
- **Storage eviction by the browser.** Only concerns the webapp, which asks the browser for persistent storage. A pending change evicted before being sent would be lost.
- **Encryption in the browser.** The age format is standard and nothing is invented, but the `age-encryption` library is young (version 0.4), and yuzu has not been audited.
- **Key not post-quantum.** The vault key is an X25519 key, readable by every version of age. The post-quantum hybrid key requires age 1.3 or later; switching to it means re-encrypting the vault.
- **Several shells to maintain.** The code is shared, but storage and distribution differ: the applications are installed and updated by hand, from files.
- **Biometrics.** Not done on any client. On Windows, WebAuthn PRF is a candidate: Windows Hello supports it only from the February 2026 update of Windows 11 24H2/25H2 onwards, according to third-party tests ([Corbado](https://www.corbado.com/blog/passkeys-prf-webauthn)), not official release notes.
- **A single maintainer.** `tools/decrypt.sh` turns the vault back into plain Markdown files: it is the way out.
