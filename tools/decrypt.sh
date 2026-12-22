#!/bin/sh
# Decrypts the whole vault without yuzu, using the open source tool age
# (https://age-encryption.org; Debian/Ubuntu: apt install age).
#
#   tools/decrypt.sh [vault_folder] [output_folder]
#
# Asks for the vault password, then writes one plaintext Markdown note per
# file. The decrypted key only stays in a temporary file, deleted at the end.
set -eu

vault=${1:-data}
output=${2:-decrypted-notes}

command -v age >/dev/null || { echo "age is not installed: https://age-encryption.org" >&2; exit 1; }
key_file=$vault/vault-key.age
[ -f "$key_file" ] || key_file=$vault/identity.age  # name used by the first prototype
[ -f "$key_file" ] || { echo "$vault/vault-key.age not found" >&2; exit 1; }

umask 077
key=$(mktemp)
trap 'rm -f "$key"' EXIT
age -d -o "$key" "$key_file"

mkdir -p "$output"
for file in "$vault"/notes/*.md.age; do
    [ -e "$file" ] || continue
    name=$(basename "$file" .age)
    age -d -i "$key" -o "$output/$name" "$file"
    echo "$output/$name"
done
