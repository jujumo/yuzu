# Comparison: Joplin and alternatives

The study yuzu comes from: the existing tools, as of 2026-12-21, based on web research, and yuzu next to them. Sources are at the bottom of the page. The [README](../README.md#compared-with-the-alternatives) has a summary.

## Requirements

- Single user, on Windows, Android and Linux.
- Self-hosting in Docker (Synology NAS or Debian).
- Offline use with a cache on the client, then synchronization.
- Strong end-to-end encryption.
- Markdown with embedded images and tables, editable everywhere.
- Password or biometrics on every opening.
- Webapp.

## Table

Legend: ✅ yes · ⚠️ partial or conditional · ❌ no · ❓ not verified.

| Solution | Self-host. | Offline | E2EE (sync) | Encrypted local cache | Markdown + images + tables | Lock on opening | Webapp | Win / Android / Linux |
|---|---|---|---|---|---|---|---|---|
| **yuzu** | ✅ | ⚠️ applications, not the webapp | ✅ age | ✅ | ✅ images embedded in the note | ⚠️ password, no biometrics | ✅ online only | ✅ |
| **Joplin** | ✅ | ✅ | ✅ AES-256-GCM | ❌ | ✅ | ⚠️ Android only | ⚠️ official beta | ✅ |
| **Standard Notes** | ✅ | ✅ | ✅ | ✅ ❓ | ⚠️ paid | ✅ | ✅ | ✅ |
| **Notesnook** | ⚠️ beta, unsupported | ✅ | ✅ | ✅ ❓ | ⚠️ rich text | ⚠️ Pro plan | ✅ | ✅ |
| **Obsidian + LiveSync** | ✅ CouchDB | ✅ | ✅ | ❌ | ✅ | ⚠️ plugins | ❌ | ✅ |
| **Trilium** | ✅ | ⚠️ PC only | ❌ | ⚠️ protected notes | ⚠️ rich text | ⚠️ protected notes | ✅ | ⚠️ unofficial Android |
| **SilverBullet** | ✅ | ✅ PWA | ❌ | ❌ | ✅ | ❌ | ✅ | ✅ PWA |
| **CryptPad** | ✅ | ❌ | ✅ | n/a | ⚠️ | ⚠️ login | ✅ | ✅ browser |
| **Cryptee** | ❌ | ✅ PWA | ✅ | ✅ ❓ | ✅ | ✅ ❓ | ✅ | ✅ PWA |

## Details by solution

### yuzu
- Built for exactly these requirements, hence the ticks. What the table does not show is what it lacks.
- A prototype with a single maintainer, not audited. No search, no tags, no history of versions, no attachments other than images, no biometrics.
- Single user, designed for fewer than a hundred notes. No iOS or macOS client.
- The applications are installed and updated by hand, from files: no store, no automatic update.
- Sync does not merge: on a conflict the user picks one version and the other is lost.
- A lost password cannot be recovered.
- Strong points: the local cache is encrypted as well as the sync; the server is one small container with a folder of files and no database; the vault is in the age format and can be decrypted without yuzu.

### Joplin
- There is now an **official webapp in beta**: the mobile app compiled for the browser, installable as a PWA, with local storage and offline use. Only one instance open at a time.
- Its synchronization to a self-hosted target remains to be tested: on `app.joplincloud.com`, the team says it restricts sync to Joplin Cloud; another version is published on `joplin.github.io/web-app`.
- Lock: biometrics on Android, requested only on cold start. Nothing native on PC; an "App Locker" plugin locks the screen after inactivity.
- The local database is not encrypted: encryption only covers sync. A screen lock is therefore cosmetic. This point comes from a secondary source and my own knowledge of Joplin, not from the official docs.

### Standard Notes
- Server and webapp can be self-hosted (the webapp is a folder of static files).
- Passcode requested on every launch, biometrics on mobile, offline use: included in the free plan.
- Weak point: the Markdown and "Super" editors, files and images are paid features. When self-hosting, an "offline subscription" is needed; a price of $39/year is quoted in an old forum post, to be rechecked.
- Algorithms (XChaCha20-Poly1305, Argon2id) and local storage encryption: quoted from memory, not rechecked.

### Notesnook
- Webapp, Windows/Android/Linux apps, offline use, E2EE.
- Official sync server in Docker but in beta (`v1.0-beta.14`), unsupported, with MongoDB and MinIO: heavy for a NAS.
- The app lock exists on the web (PIN, password or security key) but belongs to the Pro plan. A forum post claims that self-hosting unlocks the Pro features; no official source confirms it.
- Rich text editor, not native Markdown (Markdown export possible): quoted from memory.

### Obsidian + Self-hosted LiveSync
- The best Markdown editor of the lot, E2EE sync through self-hosted CouchDB.
- No webapp. The vault is a folder of plaintext files; the locking plugins are either mere screens or partial, unaudited encryption.
- Proprietary software (free of charge).

### Trilium (TriliumNext)
- "Protected notes" are encrypted note by note behind a password, with a time-limited session. This is not end-to-end: the server decrypts when the web interface is used.
- On mobile: the server's web interface (hence online) or TriliumDroid, an unofficial Android app whose version must match the server's.
- Rich text editor, not native Markdown.

### SilverBullet
- Offline Markdown PWA, very close to the intended user experience.
- No encryption: plaintext files on the server and in the browser.

### CryptPad
- Solid E2EE, self-hostable, but no offline mode and no mobile app planned.

### Cryptee
- Ticks almost every box in terms of use, but it is a hosted service: no self-hosting.

### To evaluate: MintNotes
- Small self-hosted project (one Docker service + SQLite), Markdown, E2EE in the browser (Web Crypto, IndexedDB), PWA with deferred sync.
- It is the closest to what a custom build would be. Maturity, maintenance and crypto quality not verified: I only know this project from its README.

## Conclusion

No existing solution cleanly ticks every box.

1. **Self-hosted Standard Notes** is the most complete: only Markdown with images requires the offline subscription.
2. **Joplin** has a beta webapp and Android biometrics. What remains is the lack of a lock on PC and the plaintext local cache.
3. **Notesnook** would be suitable if rich text is acceptable and the beta server is not a concern.

The criterion that eliminates the most candidates is not the lock itself but what it protects: a lock is only worth something if the local cache is encrypted with a key derived from the password. Joplin, Obsidian and SilverBullet fail on this point.

yuzu was built to tick these boxes and nothing more. Each tool above is more mature and does much more: for anything beyond a small personal vault, pick one of them.

## Sources

- Joplin: [webapp](https://joplinapp.org/help/apps/web), [webapp specification](https://joplinapp.org/help/dev/spec/web_app), [questions about app.joplincloud.com](https://discourse.joplinapp.org/t/questions-about-app-joplincloud-com/47247), [Nextcloud sync from the webapp](https://discourse.joplinapp.org/t/https-app-joplincloud-com-not-syncing-to-nextcloud/49838), [E2EE](https://joplinapp.org/help/apps/sync/e2ee), [native encryption](https://joplinapp.org/help/dev/spec/e2ee/native_encryption), [biometrics](https://discourse.joplinapp.org/t/biometrics-automatically-relock-after-a-while-in-background/30831), [lock on launch](https://discourse.joplinapp.org/t/password-protect-app-on-launching/44158), [App Locker plugin](https://joplinapp.org/plugins/plugin/joplin.plugin.app.locker)
- Standard Notes: [self-hosted subscriptions](https://docs.standardnotes.com/self-hosting/subscriptions), [offline subscription](https://StandardNotes.org/help/48/can-i-use-extensions-with-a-self-hosted-server), [app repository](https://github.com/standardnotes/app), [Extended plan](https://standardnotes.com/extended)
- Notesnook: [app lock](https://notesnook.com/help/app-lock), [pricing](https://notesnook.com/pricing), [server Docker image](https://hub.docker.com/r/streetwriters/notesnook-sync), [Privacy Guides discussion](https://discuss.privacyguides.net/t/open-source-but-needs-subscription-even-for-offline-use/28125)
- Obsidian: [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync), [Lock Screen plugin](https://community.obsidian.md/plugins/obsidian-lock-screen-plugin), [Meld Encrypt](https://community.obsidian.md/plugins/meld-encrypt), [encryption at rest (forum)](https://forum.obsidian.md/t/password-protect-lock-folder-encryption-at-rest/1754?page=6)
- Trilium: [documentation](https://docs.triliumnotes.org), [releases](https://github.com/TriliumNext/Trilium/releases), [TriliumDroid](https://alternativeto.net/software/triliumdroid/about)
- SilverBullet: [repository](https://github.com/silverbulletmd/silverbullet)
- CryptPad: [FAQ](https://docs.cryptpad.org/en/FAQ.html), [about](https://cryptpad.org/about)
- Cryptee: [site](https://crypt.ee), [installation](https://crypt.ee/download)
- MintNotes: [repository](https://github.com/gouou7/mintnotes)
