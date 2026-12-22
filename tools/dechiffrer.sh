#!/bin/sh
# Déchiffre tout le coffre sans yuzu, avec l'outil open source age
# (https://age-encryption.org ; Debian/Ubuntu : apt install age).
#
#   tools/dechiffrer.sh [dossier_du_coffre] [dossier_de_sortie]
#
# Demande le mot de passe du coffre, puis écrit une note Markdown en clair par
# fichier. La clé déchiffrée ne reste que dans un fichier temporaire, effacé à la fin.
set -eu

coffre=${1:-data}
sortie=${2:-notes-en-clair}

command -v age >/dev/null || { echo "age n'est pas installé : https://age-encryption.org" >&2; exit 1; }
[ -f "$coffre/identity.age" ] || { echo "$coffre/identity.age introuvable" >&2; exit 1; }

umask 077
cle=$(mktemp)
trap 'rm -f "$cle"' EXIT
age -d -o "$cle" "$coffre/identity.age"

mkdir -p "$sortie"
for fichier in "$coffre"/notes/*.md.age; do
    [ -e "$fichier" ] || continue
    nom=$(basename "$fichier" .age)
    age -d -i "$cle" -o "$sortie/$nom" "$fichier"
    echo "$sortie/$nom"
done
