# Comparatif : Joplin et alternatives

État au 21/12/2026, d'après des recherches web. Les sources sont en bas de page.

## Besoins

- Mono-utilisateur, sur Windows, Android et Linux.
- Auto-hébergement en Docker (NAS Synology ou Debian).
- Hors ligne avec cache sur le client, puis synchronisation.
- Chiffrement fort de bout en bout.
- Markdown avec images embarquées et tableaux, éditable partout.
- Mot de passe ou biométrie à chaque ouverture.
- Webapp.

## Tableau

Légende : ✅ oui · ⚠️ partiel ou sous condition · ❌ non · ❓ non vérifié.

| Solution | Auto-héb. | Hors ligne | E2EE (synchro) | Cache local chiffré | Markdown + images + tableaux | Verrou à l'ouverture | Webapp | Win / Android / Linux |
|---|---|---|---|---|---|---|---|---|
| **Joplin** | ✅ | ✅ | ✅ AES-256-GCM | ❌ | ✅ | ⚠️ Android seulement | ⚠️ bêta officielle | ✅ |
| **Standard Notes** | ✅ | ✅ | ✅ | ✅ ❓ | ⚠️ payant | ✅ | ✅ | ✅ |
| **Notesnook** | ⚠️ bêta, sans support | ✅ | ✅ | ✅ ❓ | ⚠️ texte riche | ⚠️ offre Pro | ✅ | ✅ |
| **Obsidian + LiveSync** | ✅ CouchDB | ✅ | ✅ | ❌ | ✅ | ⚠️ plugins | ❌ | ✅ |
| **Trilium** | ✅ | ⚠️ PC seulement | ❌ | ⚠️ notes protégées | ⚠️ texte riche | ⚠️ notes protégées | ✅ | ⚠️ Android non officiel |
| **SilverBullet** | ✅ | ✅ PWA | ❌ | ❌ | ✅ | ❌ | ✅ | ✅ PWA |
| **CryptPad** | ✅ | ❌ | ✅ | sans objet | ⚠️ | ⚠️ connexion | ✅ | ✅ navigateur |
| **Cryptee** | ❌ | ✅ PWA | ✅ | ✅ ❓ | ✅ | ✅ ❓ | ✅ | ✅ PWA |

## Détail par solution

### Joplin
- Il existe désormais une **webapp officielle en bêta** : l'app mobile compilée pour le navigateur, installable en PWA, avec stockage local et usage hors ligne. Une seule instance ouverte à la fois.
- Sa synchronisation vers une cible auto-hébergée reste à tester : sur `app.joplincloud.com`, l'équipe indique restreindre la synchro à Joplin Cloud ; une autre version est publiée sur `joplin.github.io/web-app`.
- Verrou : biométrie sur Android, demandée seulement au démarrage à froid. Rien en natif sur PC ; un plugin « App Locker » verrouille l'écran après inactivité.
- La base locale n'est pas chiffrée : le chiffrement ne couvre que la synchro. Un verrou d'écran y est donc cosmétique. Ce point vient d'une source secondaire et de ma connaissance de Joplin, pas de la doc officielle.

### Standard Notes
- Serveur et webapp auto-hébergeables (la webapp est un dossier de fichiers statiques).
- Code d'accès demandé à chaque lancement, biométrie sur mobile, hors ligne : inclus dans l'offre gratuite.
- Point faible : les éditeurs Markdown et « Super », les fichiers et images sont des fonctions payantes. En auto-hébergé, il faut un « abonnement hors ligne » ; un prix de 39 $/an est cité dans un message de forum ancien, à revérifier.
- Algorithmes (XChaCha20-Poly1305, Argon2id) et chiffrement du stockage local : cités de mémoire, non revérifiés.

### Notesnook
- Webapp, applis Windows/Android/Linux, hors ligne, E2EE.
- Serveur de synchro officiel en Docker mais en bêta (`v1.0-beta.14`), sans support, avec MongoDB et MinIO : lourd pour un NAS.
- Le verrou d'application existe sur le web (PIN, mot de passe ou clé de sécurité) mais relève de l'offre Pro. Un message de forum affirme que l'auto-hébergement débloque les fonctions Pro ; aucune source officielle ne le confirme.
- Éditeur en texte riche, pas en Markdown natif (export Markdown possible) : cité de mémoire.

### Obsidian + Self-hosted LiveSync
- Le meilleur éditeur Markdown du lot, synchro E2EE via CouchDB auto-hébergé.
- Pas de webapp. Le coffre est un dossier de fichiers en clair ; les plugins de verrouillage sont soit de simples écrans, soit des chiffrements partiels non audités.
- Logiciel propriétaire (gratuit).

### Trilium (TriliumNext)
- Les « notes protégées » sont chiffrées note par note derrière un mot de passe, avec session à durée limitée. Ce n'est pas du bout en bout : le serveur déchiffre quand on passe par l'interface web.
- Sur mobile : interface web du serveur (donc en ligne) ou TriliumDroid, appli Android non officielle dont la version doit correspondre à celle du serveur.
- Éditeur en texte riche, pas Markdown natif.

### SilverBullet
- PWA Markdown hors ligne très proche de l'ergonomie visée.
- Aucun chiffrement : fichiers en clair sur le serveur et dans le navigateur.

### CryptPad
- E2EE solide, auto-hébergeable, mais pas de mode hors ligne et pas d'appli mobile prévue.

### Cryptee
- Coche presque tout côté usage, mais c'est un service hébergé : pas d'auto-hébergement.

### À évaluer : MintNotes
- Petit projet auto-hébergé (un service Docker + SQLite), Markdown, E2EE dans le navigateur (Web Crypto, IndexedDB), PWA avec synchro différée.
- C'est le plus proche de ce que serait un développement maison. Maturité, maintenance et qualité de la crypto non vérifiées : je ne connais ce projet que par son README.

## Conclusion

Aucune solution ne coche proprement toutes les cases.

1. **Standard Notes auto-hébergé** est le plus complet : seul le Markdown avec images impose l'abonnement hors ligne.
2. **Joplin** s'est rapproché du besoin depuis ton constat : webapp bêta et biométrie Android. Il reste l'absence de verrou sur PC et le cache local en clair.
3. **Notesnook** conviendrait si le texte riche est acceptable et si le serveur bêta ne fait pas peur.

Le critère qui élimine le plus de candidats n'est pas le verrou lui-même mais ce qu'il protège : un verrou n'a de valeur que si le cache local est chiffré avec une clé dérivée du mot de passe. Joplin, Obsidian et SilverBullet échouent sur ce point.

Avant de développer, deux essais valent le coup : Standard Notes auto-hébergé (une journée) et MintNotes (une demi-journée).

## Sources

- Joplin : [webapp](https://joplinapp.org/help/apps/web), [spécification webapp](https://joplinapp.org/help/dev/spec/web_app), [questions sur app.joplincloud.com](https://discourse.joplinapp.org/t/questions-about-app-joplincloud-com/47247), [synchro Nextcloud depuis la webapp](https://discourse.joplinapp.org/t/https-app-joplincloud-com-not-syncing-to-nextcloud/49838), [E2EE](https://joplinapp.org/help/apps/sync/e2ee), [chiffrement natif](https://joplinapp.org/help/dev/spec/e2ee/native_encryption), [biométrie](https://discourse.joplinapp.org/t/biometrics-automatically-relock-after-a-while-in-background/30831), [verrou au lancement](https://discourse.joplinapp.org/t/password-protect-app-on-launching/44158), [plugin App Locker](https://joplinapp.org/plugins/plugin/joplin.plugin.app.locker)
- Standard Notes : [abonnements en auto-hébergé](https://docs.standardnotes.com/self-hosting/subscriptions), [abonnement hors ligne](https://StandardNotes.org/help/48/can-i-use-extensions-with-a-self-hosted-server), [dépôt de l'app](https://github.com/standardnotes/app), [offre Extended](https://standardnotes.com/extended)
- Notesnook : [verrou d'application](https://notesnook.com/help/app-lock), [tarifs](https://notesnook.com/pricing), [image Docker du serveur](https://hub.docker.com/r/streetwriters/notesnook-sync), [discussion Privacy Guides](https://discuss.privacyguides.net/t/open-source-but-needs-subscription-even-for-offline-use/28125)
- Obsidian : [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync), [plugin Lock Screen](https://community.obsidian.md/plugins/obsidian-lock-screen-plugin), [Meld Encrypt](https://community.obsidian.md/plugins/meld-encrypt), [chiffrement au repos (forum)](https://forum.obsidian.md/t/password-protect-lock-folder-encryption-at-rest/1754?page=6)
- Trilium : [documentation](https://docs.triliumnotes.org), [versions](https://github.com/TriliumNext/Trilium/releases), [TriliumDroid](https://alternativeto.net/software/triliumdroid/about)
- SilverBullet : [dépôt](https://github.com/silverbulletmd/silverbullet)
- CryptPad : [FAQ](https://docs.cryptpad.org/en/FAQ.html), [à propos](https://cryptpad.org/about)
- Cryptee : [site](https://crypt.ee), [installation](https://crypt.ee/download)
- MintNotes : [dépôt](https://github.com/gouou7/mintnotes)
