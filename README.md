# yuzu

Étude pour un petit coffre-fort de notes chiffrées, auto-hébergé et utilisable hors ligne.

## Besoins

- Mono-utilisateur, sur Windows, Android et Linux.
- Serveur en Docker sur NAS Synology ou Debian.
- Notes Markdown avec images et tableaux, éditables hors ligne puis synchronisées.
- Chiffrement de bout en bout, cache local chiffré.
- Mot de passe ou biométrie à chaque ouverture.
- Webapp, plus un client Android pour garantir le hors ligne.
- Pas de base de données : des fichiers Markdown (moins de 100) chiffrés un par un.
- Synchro simple, sans historique : le serveur refuse une modification en conflit et l'utilisateur tranche.

## Documents

- [Comparatif de Joplin et de ses alternatives](docs/comparatif.md)
- [Estimation d'un développement maison](docs/estimation.md)

## Recommandation

Aucune solution existante ne coche toutes les cases. Standard Notes auto-hébergé est la plus proche, au prix d'un abonnement pour le Markdown avec images. Un développement maison (PWA + client Android + dépôt de fichiers chiffrés, sans base de données, conflits de synchro résolus par l'utilisateur) représente 29 à 48 jours pour un MVP, 38 à 64 jours avec la biométrie et l'import Joplin.

## Proto

Un premier proto couvre le serveur et la webapp : création et déverrouillage du coffre, notes Markdown (lecture, édition, suppression), cache local, synchro et résolution des conflits. L'éditeur a une barre d'outils (gras, italique, liens, lien vers une note, code, listes, cases à cocher, titres, tableau, date, image) et un aperçu côte à côte. Les images sont embarquées dans la note en base64, réduites à 1600 px ; une note ne dépasse pas 8 Mo. Pas encore : client Android, biométrie, pièces jointes autres que des images, dessin, recherche, service worker.

### Lancer

```
make deploy                 # construit l'image et démarre le conteneur
```

Au premier lancement, `make deploy` crée `.env` (utilisateur propriétaire des fichiers, port) et le dossier `data`. `make` seul liste les autres cibles : `build`, `stop`, `logs`, `status`, `test`.

Ouvrir <http://localhost:8000> et choisir un mot de passe : le coffre est créé à la première ouverture. Il n'y a rien d'autre à retenir : l'accès au serveur est protégé par un jeton dérivé du mot de passe. La webapp exige `localhost` ou HTTPS.

### Fichiers chiffrés

Ils sont dans `./data`, sur l'hôte : `identity.age` (la clé du coffre, chiffrée par le mot de passe), `notes/<id>.md.age`, et `auth.json` (de quoi vérifier le jeton d'accès ; inutile pour déchiffrer). Supprimer le conteneur ou l'image n'y touche pas ; sauvegarder le coffre revient à copier ce dossier.

Le format est celui d'[age](https://age-encryption.org). Pour tout déchiffrer sans yuzu :

```
tools/dechiffrer.sh data notes-en-clair
```

### Développer

```
cd server && python -m venv .venv && .venv/bin/pip install -e '.[test]' && .venv/bin/pytest
.venv/bin/yuzu_server --data_dir ../data --port 8000

cd web && npm install && npm test && npm run check
npm run dev                 # webapp sur http://localhost:5173, API relayée vers le port 8000
```

- `server/` : dépôt de fichiers (FastAPI), sans base de données.
- `web/` : webapp (Svelte, TypeScript). La synchro est dans `web/src/lib/sync.ts`.
