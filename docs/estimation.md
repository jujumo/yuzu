# Estimate: building the notes vault

The figures are my own estimates, in days of focused work for a single developer assisted by Claude Code. A first prototype exists (server, webapp, sync: see `README.md`), but the figures have not been adjusted to it.

## Target architecture

No database, on either the client or the server: the vault is a set of Markdown files (fewer than 100 notes) and attachments, encrypted one by one. The same TypeScript code runs in two shells:

- a **PWA** for Windows and Linux;
- an **Android application** (Capacitor), which bundles the code and stores the cache in the application's private folder, for guaranteed offline use.

The server is a plain store of encrypted files. It is authoritative; each client keeps a cache of it.

```
Client (PWA or Android app)                 Server (Docker)
┌────────────────────────────────┐          ┌─────────────────────────┐
│ Markdown editor + preview      │          │ Minimal HTTP API        │
│ Crypto (key in memory)         │  HTTPS   │ files/  (encrypted)     │
│ Cache of encrypted files       │ ◄──────► │ identity.age            │
│  · PWA: OPFS                   │          └─────────────────────────┘
│  · Android: private folder     │
└────────────────────────────────┘
```

The server sees neither the password, nor the keys, nor the titles, nor the content of the notes. It sees the number and size of the files.

### Why not a VeraCrypt-style container

- VeraCrypt only exists on Windows, Linux and macOS. There is no official Android client (only third-party applications such as EDS), and nothing usable from a browser. Mounting requires a driver or administrator rights.
- A container is one big file: any change alters the whole of it. Two devices modified offline produce a conflict on the entire vault, instead of on a single note.

File-by-file encryption (the approach of Cryptomator or gocryptfs) gives the same protection at rest, works everywhere and syncs note by note. This is the chosen option, in the [age](https://age-encryption.org) format: an open, specified format with several free implementations (age in Go, rage in Rust, typage in TypeScript).

### Vault format

- **One encrypted file per note and per attachment**, named with a random identifier. A note's title and tags are in its YAML header, and therefore encrypted with it.
- **`notes/<id>.md.age`**: each note is encrypted for the vault key, an age X25519 key.
- **`identity.age`**: the vault key, encrypted with the password (scrypt). A new device only needs this file and the password.
- **File version**: the SHA-256 hash of its encrypted content, computed by the server. Nothing else to store.

No history is kept: the server only holds the latest version of each file.

**Durability.** The encrypted files are in a host folder mounted into the container: they outlive the server. They can be read without yuzu, using the `age` CLI:

```
age -d -o key.txt identity.age          # asks for the password
age -d -i key.txt notes/<id>.md.age     # prints the decrypted note
```

`tools/decrypt.sh` does the same for the whole vault.

The client caches the encrypted files and, for each one, the server version it is based on and a "pending" mark if it was changed locally. The note list and search work by decrypting the cache in memory: with fewer than 100 files, no index is needed. An export produces a folder of plaintext `.md` files.

### Synchronization

**Server.** It applies changes in the order they arrive. Each write or deletion states the version it is based on. If that is no longer the current version, the server refuses and returns a conflict error; it will keep refusing until the client sends a change based on the current version. The server merges nothing.

**Client, on opening.** It updates its cache:

1. request the list of files and their versions;
2. send the pending changes, with the conflict handling described below;
3. download the files whose version has changed, and drop from the cache those that are gone from the server.

If the server is unreachable, the client keeps the last known version.

**Client, on editing.** Notes open in reading mode. Switching to editing mode allows the note to be changed. As soon as editing is finished:

1. the note is saved to the cache and marked "pending";
2. the client sends it to the server;
3. if the server accepts, the mark is cleared;
4. if the server is unreachable, sending is postponed until the application is next opened;
5. if the server returns a conflict, the client asks the user what to do.

**Conflict.** The client downloads the server version and offers three choices:

- **keep my version**: it is sent again, based on the server's current version, and replaces it;
- **keep the server version**: the local change is discarded;
- **keep both**: my version becomes a new note, and the original note takes the server version. The user can then reconcile them by hand.

Until the user has chosen, the note stays "pending" and the question is asked again on the next opening. Deletions follow the same rule: a note changed on one side and deleted on the other triggers the same question.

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

Operations with a token: list the files with their version, read a file, write a file conditionally (`If-Match`, or `If-None-Match: *` when creating), delete conditionally, read `identity.age`; plus two operations without a token: read the salt and create the vault (only once). The data are files in a host folder mounted into the container (bind volume), written atomically (temporary file, then rename) under a lock, which guarantees the order of arrival. The user only has to remember the password: the client derives an access token from it (scrypt, with a salt specific to the server), and the server only keeps its hash in `auth.json`. This salt is distinct from the one in `identity.age`, so the token reveals nothing about the vault key. Without a valid token, the server only gives out the salt: nothing that allows passwords to be tested offline. It limits attempts to 10 per minute per address. Backing up the vault amounts to copying the folder.

## Technologies (all open source)

| Component | Choice | License |
|---|---|---|
| Client | TypeScript, Svelte, Vite | MIT |
| Editor | CodeMirror 6 | MIT |
| Markdown rendering | markdown-it (GFM tables) + DOMPurify | MIT / Apache-2.0 |
| Crypto | age format (X25519, scrypt, ChaCha20-Poly1305) via `age-encryption` | BSD-3-Clause |
| PWA local storage | OPFS (Origin Private File System) | W3C standard |
| Android shell | Capacitor, Filesystem plugin | MIT |
| PWA offline use | Service worker via `vite-plugin-pwa` (Workbox) | MIT |
| Biometrics | Android: Keystore + BiometricPrompt; Windows: WebAuthn PRF | AOSP / W3C standard |
| Server | Python, FastAPI, file system | MIT |
| Tests | Vitest, Playwright, pytest | MIT / Apache-2.0 |
| Deployment | Docker Compose behind the existing reverse proxy | Apache-2.0 |

## Security principles

- Password → scrypt → decrypts `identity.age`, which contains the (random) vault key. Changing the password only re-encrypts this file.
- Each note is encrypted for the vault key (X25519, then ChaCha20-Poly1305 with a per-file key).
- The local cache only contains encrypted data. The vault key only lives in memory and disappears on locking, on closing or after inactivity.
- Biometrics: on Android, the vault key is encrypted with a Keystore key unlocked by fingerprint; on Windows, with the secret of a PRF passkey. The password remains the fallback.
- On Android, the code is in the APK: the server cannot replace it.

## Cost breakdown

### MVP: password only

| Work item | Days |
|---|---|
| Vault format and crypto, with test vectors | 2 – 4 |
| Local cache as encrypted files, shared by OPFS and Android | 2 – 4 |
| Interface: list, navigation, desktop and mobile layout | 4 – 6 |
| Markdown editor (reading and editing modes), preview, tables | 3 – 5 |
| Images and attachments (paste, encrypt, display) | 3 – 4 |
| Server: file store, conditional writes, password access, Docker image | 2 – 3 |
| Sync: cache updates, pending changes, conflict dialog | 3 – 5 |
| Password locking and automatic locking | 1 – 2 |
| PWA: installation, offline use, updates | 2 – 3 |
| Android client: Capacitor, native storage, signed APK | 3 – 5 |
| End-to-end tests on several devices | 3 – 5 |
| Synology / Debian deployment, backup, docs | 1 – 2 |
| **MVP total** | **29 – 48** |

### Comfort version: on top of the MVP

| Work item | Days |
|---|---|
| Biometrics on Android (Keystore) and Windows (WebAuthn PRF) | 3 – 5 |
| Import from Joplin | 2 – 3 |
| Full-text search and tags | 1 – 2 |
| Side-by-side comparison of the two versions in a conflict | 1 – 2 |
| Plaintext export and backup | 1 – 2 |
| Password change | 1 – 2 |
| **Comfort total** | **9 – 16** |

Grand total: **38 to 64 days**, i.e. 2 to 3 months full time, or more likely 4 to 8 months of spare time.

Compared with the previous version (45 to 74 days): sync without history or automatic merging drops from 7 – 11 to 3 – 5 days, and the history and purge work items disappear.

## Risks

- **No history.** Choosing "keep my version" or "keep the server version" in a conflict destroys the other version. The only safety net is the backup of the server folder; schedule it.
- **More frequent conflicts if the application stays open.** The cache is only refreshed on opening: a tab left open for several days on the PC edits an outdated version. The conflict is detected and nothing is lost, but it has to be resolved by hand.
- **Two shells to maintain.** The code is shared, but storage, biometrics and distribution (an APK to install and update by hand) differ.
- **Biometrics on PC.** Windows Hello: only from the February 2026 update of Windows 11 24H2/25H2 onwards. Linux: no platform authenticator, hence password or USB key. These versions come from third-party tests (Corbado), not from official release notes.
- **Storage eviction by the browser.** Only concerns the PWA on PC. Request persistent storage; a pending change evicted before being sent would be lost.
- **Crypto in the browser.** The age format is standard and nothing is invented, but the `age-encryption` library is young (version 0.4).
- **Key not post-quantum.** The prototype uses an X25519 key, readable by every version of age. The post-quantum hybrid key requires age 1.3 or later; switching to it means re-encrypting the vault.
- **Trust in the served JavaScript.** On PC, the PWA runs the code the server sends: a compromised server can steal the password. Self-hosting reduces this risk without eliminating it.
- **Open vault creation.** As long as no vault exists, the first person to reach the server can create it. Create the vault before exposing the server.
- **Lost password = lost data.** Plan for a printable recovery key.
- **Maintenance.** A home-made tool has a single maintainer; exporting to plaintext Markdown files provides a way out.

## Recommendation

First try self-hosted Standard Notes and MintNotes (see `comparison.md`). If neither is suitable, the MVP is feasible; start with the vault format and sync, which can be tested without an interface.

## Sources

- [WebAuthn PRF: state of support (Corbado)](https://www.corbado.com/blog/passkeys-prf-webauthn)
- [Support by credential manager (Corbado)](https://www.corbado.com/blog/webauthn-l3-credential-manager-support)
- [PRF guide for developers (Yubico)](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html)
- [PRF tracking in Firefox](https://bugzilla.mozilla.org/show_bug.cgi?id=1863819)
