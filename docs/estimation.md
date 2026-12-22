# Estimate: building the notes vault

The figures are my own estimates, in days of focused work for a single developer assisted by Claude Code. A first prototype exists (server, webapp, sync: see `README.md`), but the figures have not been adjusted to it.

## Target architecture

The architecture is described in [ARCHITECTURE.md](../ARCHITECTURE.md): the clients (webapp, Android, Windows), the vault format, the server, the sync rules, the security principles and the two deployment configurations. In short:

- no database, on either the client or the server: the vault is a set of Markdown files (fewer than 100 notes) and attachments, encrypted one by one;
- the server is a plain store of encrypted files, and each client keeps a cache of it;
- the same TypeScript code runs in three shells: a webapp (no offline use), an Android application and a Windows application (both usable offline).

### Why not a VeraCrypt-style container

- VeraCrypt only exists on Windows, Linux and macOS. There is no official Android client (only third-party applications such as EDS), and nothing usable from a browser. Mounting requires a driver or administrator rights.
- A container is one big file: any change alters the whole of it. Two devices modified offline produce a conflict on the entire vault, instead of on a single note.

File-by-file encryption (the approach of Cryptomator or gocryptfs) gives the same protection at rest, works everywhere and syncs note by note. This is the chosen option, in the [age](https://age-encryption.org) format: an open, specified format with several free implementations (age in Go, rage in Rust, typage in TypeScript).

## Technologies (all open source)

| Component | Choice | License |
|---|---|---|
| Client | TypeScript, Svelte, Vite | MIT |
| Editor | CodeMirror 6 | MIT |
| Markdown rendering | markdown-it (GFM tables) + DOMPurify | MIT / Apache-2.0 |
| Crypto | age format (X25519, scrypt, ChaCha20-Poly1305) via `age-encryption` | BSD-3-Clause |
| Webapp local storage | OPFS (Origin Private File System) | W3C standard |
| Android shell | Capacitor, Filesystem plugin | MIT |
| Windows shell | To be chosen: Tauri or Electron | MIT / Apache-2.0 |
| Biometrics | Android: Keystore + BiometricPrompt; Windows: Windows Hello (mechanism depends on the shell; WebAuthn PRF is a candidate) | AOSP / W3C standard |
| Server | Python, FastAPI, file system | MIT |
| Tests | Vitest, Playwright, pytest | MIT / Apache-2.0 |
| Deployment | Docker Compose; on the Internet, behind an HTTPS reverse proxy kept outside this repository | Apache-2.0 |

## Cost breakdown

### MVP: password only

| Work item | Days |
|---|---|
| Vault format and crypto, with test vectors | 2 – 4 |
| Local cache as encrypted files, shared by OPFS, Android and Windows | 2 – 4 |
| Interface: list, navigation, desktop and mobile layout | 4 – 6 |
| Markdown editor (reading and editing modes), preview, tables | 3 – 5 |
| Images and attachments (paste, encrypt, display) | 3 – 4 |
| Server: file store, conditional writes, password access, Docker image | 2 – 3 |
| Sync: cache updates, pending changes, conflict dialog | 3 – 5 |
| Password locking and automatic locking | 1 – 2 |
| Android client: Capacitor, native storage, signed APK | 3 – 5 |
| Windows client: native shell, storage, installer | 3 – 5 |
| End-to-end tests on several devices | 3 – 5 |
| Synology / Debian deployment, HTTPS, backup, docs | 1 – 2 |
| **MVP total** | **30 – 50** |

### Comfort version: on top of the MVP

| Work item | Days |
|---|---|
| Biometrics on Android (Keystore) and Windows (Windows Hello) | 3 – 5 |
| Import from Joplin | 2 – 3 |
| Full-text search and tags | 1 – 2 |
| Side-by-side comparison of the two versions in a conflict | 1 – 2 |
| Plaintext export and backup | 1 – 2 |
| Password change | 1 – 2 |
| **Comfort total** | **9 – 16** |

Grand total: **39 to 66 days**, i.e. 2 to 3 months full time, or more likely 4 to 8 months of spare time.

Compared with the previous version (45 to 74 days): sync without history or automatic merging drops from 7 – 11 to 3 – 5 days, and the history and purge work items disappear. Since then, the offline PWA (2 – 3 days) has been replaced by a native Windows client (3 – 5 days).

## Risks

- **No history.** Choosing "keep my version" or "keep the server version" in a conflict destroys the other version. The only safety net is the backup of the server folder; schedule it.
- **More frequent conflicts if the application stays open.** The cache is only refreshed on opening: a tab left open for several days on the PC edits an outdated version. The conflict is detected and nothing is lost, but it has to be resolved by hand.
- **Three shells to maintain.** The code is shared, but storage, biometrics and distribution (an APK and a Windows installer to install and update by hand) differ.
- **Biometrics on Windows.** The mechanism depends on the shell, which is not chosen. If it is WebAuthn PRF: Windows Hello supports it only from the February 2026 update of Windows 11 24H2/25H2 onwards, according to third-party tests (Corbado), not official release notes. Linux uses the webapp: password only.
- **Windows shell not chosen.** The 3 – 5 days for the Windows client assume it is as simple to wrap as Android with Capacitor; this has not been tried.
- **Storage eviction by the browser.** Only concerns the webapp. Request persistent storage; a pending change evicted before being sent would be lost.
- **Crypto in the browser.** The age format is standard and nothing is invented, but the `age-encryption` library is young (version 0.4).
- **Key not post-quantum.** The prototype uses an X25519 key, readable by every version of age. The post-quantum hybrid key requires age 1.3 or later; switching to it means re-encrypting the vault.
- **Trust in the served JavaScript.** The webapp runs the code the server sends: a compromised server can steal the password. Self-hosting reduces this risk without eliminating it; the Android and Windows clients do not have it.
- **Webapp on plain HTTP.** Outside `localhost`, browsers refuse the webapp access to encryption and local storage without HTTPS. On the local network, for debugging, an SSH tunnel to `localhost` avoids the problem; a browser setting also works around it, but the access token and the webapp code then travel unprotected.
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
