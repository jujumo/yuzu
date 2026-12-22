# Estimation : développer le coffre-fort de notes

Les chiffres sont mes estimations, en jours de travail concentré pour un développeur seul assisté par Claude Code. Un premier proto existe (serveur, webapp, synchro : voir le `README.md`), mais les chiffres n'ont pas été recalés dessus.

## Architecture cible

Pas de base de données, ni côté client ni côté serveur : le coffre est un ensemble de fichiers Markdown (moins de 100 notes) et de pièces jointes, chiffrés un par un. Le même code TypeScript tourne dans deux enveloppes :

- **PWA** pour Windows et Linux ;
- **application Android** (Capacitor), qui embarque le code et stocke le cache dans le dossier privé de l'application, pour un mode hors ligne garanti.

Le serveur est un simple dépôt de fichiers chiffrés. Il fait référence ; chaque client en garde un cache.

```
Client (PWA ou appli Android)               Serveur (Docker)
┌────────────────────────────────┐          ┌─────────────────────────┐
│ Éditeur Markdown + aperçu      │          │ API HTTP minimale       │
│ Crypto (clé en mémoire)        │  HTTPS   │ files/  (chiffrés)      │
│ Cache de fichiers chiffrés     │ ◄──────► │ identity.age            │
│  · PWA : OPFS                  │          └─────────────────────────┘
│  · Android : dossier privé     │
└────────────────────────────────┘
```

Le serveur ne voit ni le mot de passe, ni les clés, ni les titres, ni le contenu des notes. Il voit le nombre et la taille des fichiers.

### Pourquoi pas un conteneur à la VeraCrypt

- VeraCrypt n'existe que sur Windows, Linux et macOS. Pas de client Android officiel (seulement des applications tierces comme EDS), et rien d'utilisable depuis un navigateur. Le montage demande un pilote ou des droits administrateur.
- Un conteneur est un seul gros fichier : toute modification le change en entier. Deux appareils modifiés hors ligne donnent un conflit sur tout le coffre, au lieu d'une seule note.

Le chiffrement fichier par fichier (l'approche de Cryptomator ou gocryptfs) donne la même protection au repos, fonctionne partout et se synchronise note par note. C'est le choix retenu, au format [age](https://age-encryption.org) : un format ouvert et spécifié, avec plusieurs implémentations libres (age en Go, rage en Rust, typage en TypeScript).

### Format du coffre

- **Un fichier chiffré par note et par pièce jointe**, nommé par un identifiant aléatoire. Le titre et les étiquettes d'une note sont dans son en-tête YAML, donc chiffrés avec elle.
- **`notes/<id>.md.age`** : chaque note est chiffrée pour la clé du coffre, une clé age X25519.
- **`identity.age`** : la clé du coffre, chiffrée par le mot de passe (scrypt). Un nouvel appareil n'a besoin que de ce fichier et du mot de passe.
- **Version d'un fichier** : l'empreinte SHA-256 de son contenu chiffré, calculée par le serveur. Rien d'autre à stocker.

Aucun historique n'est conservé : le serveur ne garde que la dernière version de chaque fichier.

**Pérennité.** Les fichiers chiffrés sont dans un dossier de l'hôte, monté dans le conteneur : ils survivent au serveur. Ils se lisent sans yuzu, avec le CLI `age` :

```
age -d -o cle.txt identity.age          # demande le mot de passe
age -d -i cle.txt notes/<id>.md.age     # affiche la note en clair
```

`tools/dechiffrer.sh` fait la même chose pour tout le coffre.

Le client garde en cache les fichiers chiffrés, et pour chacun la version du serveur sur laquelle il est basé et une marque « en attente » s'il a été modifié localement. La liste des notes et la recherche se font en déchiffrant le cache en mémoire : à moins de 100 fichiers, aucun index n'est nécessaire. Un export donne un dossier de fichiers `.md` en clair.

### Synchronisation

**Serveur.** Il applique les modifications dans l'ordre où elles arrivent. Chaque écriture ou suppression indique la version sur laquelle elle est basée. Si ce n'est plus la version courante, le serveur refuse et renvoie une erreur de conflit ; il continuera à refuser tant que le client n'aura pas renvoyé une modification basée sur la version courante. Le serveur ne fusionne rien.

**Client, à l'ouverture.** Il met son cache à jour :

1. demander la liste des fichiers et de leurs versions ;
2. envoyer les modifications en attente, avec la gestion de conflit décrite plus bas ;
3. télécharger les fichiers dont la version a changé, et retirer du cache ceux qui ont disparu du serveur.

Si le serveur est injoignable, le client garde la dernière version connue.

**Client, à l'édition.** Les notes s'ouvrent en lecture. Passer en mode édition permet de modifier la note. Dès que l'édition est terminée :

1. la note est enregistrée dans le cache et marquée « en attente » ;
2. le client l'envoie au serveur ;
3. si le serveur accepte, la marque est retirée ;
4. si le serveur est injoignable, l'envoi est repoussé à la prochaine ouverture de l'application ;
5. si le serveur renvoie un conflit, le client demande à l'utilisateur quoi faire.

**Conflit.** Le client télécharge la version du serveur et propose trois choix :

- **garder ma version** : elle est renvoyée, basée sur la version courante du serveur, et la remplace ;
- **garder celle du serveur** : la modification locale est abandonnée ;
- **garder les deux** : ma version devient une nouvelle note, la note d'origine prend la version du serveur. L'utilisateur peut ensuite les rapprocher à la main.

Tant que l'utilisateur n'a pas choisi, la note reste « en attente » et la question est reposée à la prochaine ouverture. Les cas de suppression suivent la même règle : une note modifiée d'un côté et supprimée de l'autre déclenche la même question.

Ouverture de l'application (● = action locale du client) :

```
Utilisateur         Client (cache chiffré)                     Serveur
    │                          │                                  │
    │ ouvre et déverrouille    │                                  │
    │─────────────────────────►│ GET /files                       │
    │                          │─────────────────────────────────►│
    │                          │                                  │
    │                          ╞═ si serveur joignable ═══════════╡
    │                          │ liste (id, version)              │
    │                          │◄─────────────────────────────────│
    │                          │ ● envoie les modifications en    │
    │                          │   attente (voir fin d'édition)   │
    │                          │ GET fichiers dont la version     │
    │                          │ a changé                         │
    │                          │─────────────────────────────────►│
    │                          │ fichiers chiffrés                │
    │                          │◄─────────────────────────────────│
    │                          │ ● met le cache à jour            │
    │                          │                                  │
    │                          ╞═ si serveur injoignable ═════════╡
    │                          │ ● garde la dernière version      │
    │                          │   connue                         │
    │                          │                                  │
```

Fin d'édition :

```
Utilisateur         Client (cache chiffré)                     Serveur
    │                          │                                  │
    │ édite puis termine       │                                  │
    │─────────────────────────►│ ● enregistre dans le cache,      │
    │                          │   marque « en attente »          │
    │                          │ PUT /files/id                    │
    │                          │ If-Match: version de base        │
    │                          │─────────────────────────────────►│
    │                          │                                  │
    │                          ╞═ si version de base à jour ══════╡
    │                          │ 200 + nouvelle version           │
    │                          │◄─────────────────────────────────│
    │                          │ ● retire la marque               │
    │                          │                                  │
    │                          ╞═ si la note a changé ════════════╡
    │                          │ 412 conflit                      │
    │                          │◄─────────────────────────────────│
    │                          │ GET /files/id                    │
    │                          │─────────────────────────────────►│
    │                          │ version du serveur               │
    │                          │◄─────────────────────────────────│
    │ que faire ?              │                                  │
    │◄─────────────────────────│                                  │
    │ ma version, celle du     │                                  │
    │ serveur, ou les deux     │                                  │
    │─────────────────────────►│ PUT /files/id (*)                │
    │                          │ If-Match: version du serveur     │
    │                          │─────────────────────────────────►│
    │                          │ 200 + nouvelle version           │
    │                          │◄─────────────────────────────────│
    │                          │ ● retire la marque               │
    │                          │                                  │
    │                          ╞═ si serveur injoignable ═════════╡
    │                          │ ● reste « en attente » jusqu'à   │
    │                          │   la prochaine ouverture         │
    │                          │                                  │
```

(*) Avec « celle du serveur », rien n'est envoyé : la modification locale est abandonnée. Avec « les deux », ma version est envoyée comme nouvelle note.

### Serveur

Opérations avec jeton : lister les fichiers avec leur version, lire un fichier, écrire un fichier sous condition (`If-Match`, ou `If-None-Match: *` pour une création), supprimer sous condition, lire `identity.age`, plus deux opérations sans jeton : lire le sel et créer le coffre (une seule fois). Les données sont des fichiers dans un dossier de l'hôte monté dans le conteneur (bind volume), écrits de façon atomique (fichier temporaire puis renommage) sous un verrou, ce qui garantit l'ordre d'arrivée. L'utilisateur ne retient que le mot de passe : le client en dérive un jeton d'accès (scrypt, avec un sel propre au serveur), et le serveur n'en garde que l'empreinte dans `auth.json`. Ce sel est distinct de celui d'`identity.age`, donc le jeton ne dit rien de la clé du coffre. Sans jeton valide, le serveur ne donne que le sel : rien qui permette de tester des mots de passe hors ligne. Il limite les tentatives à 10 par minute et par adresse. Sauvegarder le coffre revient à copier le dossier.

## Technologies (toutes open source)

| Brique | Choix | Licence |
|---|---|---|
| Client | TypeScript, Svelte, Vite | MIT |
| Éditeur | CodeMirror 6 | MIT |
| Rendu Markdown | markdown-it (tableaux GFM) + DOMPurify | MIT / Apache-2.0 |
| Crypto | format age (X25519, scrypt, ChaCha20-Poly1305) via `age-encryption` | BSD-3-Clause |
| Stockage local PWA | OPFS (Origin Private File System) | standard W3C |
| Enveloppe Android | Capacitor, plugin Filesystem | MIT |
| Hors ligne PWA | Service worker via `vite-plugin-pwa` (Workbox) | MIT |
| Biométrie | Android : Keystore + BiometricPrompt ; Windows : WebAuthn PRF | AOSP / standard W3C |
| Serveur | Python, FastAPI, système de fichiers | MIT |
| Tests | Vitest, Playwright, pytest | MIT / Apache-2.0 |
| Déploiement | Docker Compose derrière le reverse proxy existant | Apache-2.0 |

## Principes de sécurité

- Mot de passe → scrypt → déchiffre `identity.age`, qui contient la clé du coffre (aléatoire). Changer de mot de passe ne rechiffre que ce fichier.
- Chaque note est chiffrée pour la clé du coffre (X25519, puis ChaCha20-Poly1305 avec une clé propre au fichier).
- Le cache local ne contient que du chiffré. La clé du coffre ne vit qu'en mémoire et disparaît au verrouillage, à la fermeture ou après inactivité.
- Biométrie : sur Android, la clé du coffre est chiffrée par une clé du Keystore déverrouillée par l'empreinte ; sur Windows, par le secret d'une passkey PRF. Le mot de passe reste le moyen de secours.
- Sur Android, le code est dans l'APK : le serveur ne peut pas le remplacer.

## Chiffrage

### MVP : mot de passe seul

| Lot | Jours |
|---|---|
| Format du coffre et crypto, avec vecteurs de test | 2 – 4 |
| Cache local en fichiers chiffrés, commun à OPFS et Android | 2 – 4 |
| Interface : liste, navigation, mise en page PC et mobile | 4 – 6 |
| Éditeur Markdown (modes lecture et édition), aperçu, tableaux | 3 – 5 |
| Images et pièces jointes (coller, chiffrer, afficher) | 3 – 4 |
| Serveur : dépôt de fichiers, écriture conditionnelle, accès par mot de passe, image Docker | 2 – 3 |
| Synchro : mise à jour du cache, envois en attente, dialogue de conflit | 3 – 5 |
| Verrouillage par mot de passe et verrouillage automatique | 1 – 2 |
| PWA : installation, hors ligne, mises à jour | 2 – 3 |
| Client Android : Capacitor, stockage natif, APK signé | 3 – 5 |
| Tests de bout en bout sur plusieurs appareils | 3 – 5 |
| Déploiement Synology / Debian, sauvegarde, doc | 1 – 2 |
| **Total MVP** | **29 – 48** |

### Version confort : en plus du MVP

| Lot | Jours |
|---|---|
| Biométrie sur Android (Keystore) et Windows (WebAuthn PRF) | 3 – 5 |
| Import depuis Joplin | 2 – 3 |
| Recherche plein texte et étiquettes | 1 – 2 |
| Comparaison côte à côte des deux versions lors d'un conflit | 1 – 2 |
| Export en clair et sauvegarde | 1 – 2 |
| Changement de mot de passe | 1 – 2 |
| **Total confort** | **9 – 16** |

Total général : **38 à 64 jours**, soit 2 à 3 mois à temps plein, ou plutôt 4 à 8 mois sur du temps personnel.

Par rapport à la version précédente (45 à 74 jours) : la synchro sans historique ni fusion automatique passe de 7 – 11 à 3 – 5 jours, et les lots d'historique et de purge disparaissent.

## Risques

- **Pas d'historique.** Choisir « garder ma version » ou « garder celle du serveur » lors d'un conflit détruit l'autre version. Le seul filet est la sauvegarde du dossier du serveur ; la planifier.
- **Conflits plus fréquents si l'application reste ouverte.** Le cache n'est rafraîchi qu'à l'ouverture : un onglet resté ouvert plusieurs jours sur le PC édite une version périmée. Le conflit est détecté et rien n'est perdu, mais il faut le résoudre à la main.
- **Deux enveloppes à maintenir.** Le code est commun, mais le stockage, la biométrie et la distribution (APK à installer et mettre à jour à la main) diffèrent.
- **Biométrie sur PC.** Windows Hello : seulement à partir de la mise à jour de février 2026 de Windows 11 24H2/25H2. Linux : pas d'authentificateur de plateforme, donc mot de passe ou clé USB. Ces versions viennent de tests tiers (Corbado), pas des notes de version officielles.
- **Éviction du stockage par le navigateur.** Ne concerne que la PWA sur PC. Demander le stockage persistant ; une modification en attente évincée avant son envoi serait perdue.
- **Crypto dans le navigateur.** Le format age est standard et rien n'est inventé, mais la bibliothèque `age-encryption` est jeune (version 0.4).
- **Clé non post-quantique.** Le proto utilise une clé X25519, lisible par toutes les versions d'age. La clé hybride post-quantique exige age 1.3 ou plus ; y passer demande de rechiffrer le coffre.
- **Confiance dans le JavaScript servi.** Sur PC, la PWA exécute le code que le serveur envoie : un serveur compromis peut voler le mot de passe. L'auto-hébergement réduit ce risque sans l'annuler.
- **Création du coffre ouverte.** Tant qu'aucun coffre n'existe, le premier venu qui atteint le serveur peut le créer. Créer le coffre avant d'exposer le serveur.
- **Perte du mot de passe = perte des données.** Prévoir une clé de secours à imprimer.
- **Maintenance.** Un outil maison n'a qu'un mainteneur ; l'export en fichiers Markdown en clair permet d'en sortir.

## Recommandation

Tester d'abord Standard Notes auto-hébergé et MintNotes (voir `comparatif.md`). Si aucun ne convient, le MVP est faisable ; commencer par le format du coffre et la synchro, qui se testent sans interface.

## Sources

- [WebAuthn PRF : état du support (Corbado)](https://www.corbado.com/blog/passkeys-prf-webauthn)
- [Support par gestionnaire d'identifiants (Corbado)](https://www.corbado.com/blog/webauthn-l3-credential-manager-support)
- [Guide PRF pour développeurs (Yubico)](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html)
- [Suivi PRF dans Firefox](https://bugzilla.mozilla.org/show_bug.cgi?id=1863819)
