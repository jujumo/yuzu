// Chiffrement au format age (https://age-encryption.org), pour que les fichiers
// restent lisibles sans yuzu :
//   age -d identity.age > cle.txt        (demande le mot de passe)
//   age -d -i cle.txt notes/<id>.md.age

import { scryptAsync } from '@noble/hashes/scrypt.js'
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption'

export class WrongPassword extends Error {}

const SECRET_PREFIX = 'AGE-SECRET-KEY-'

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

export function newSalt(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)))
}

/** Jeton d'accès au serveur, dérivé du mot de passe : l'utilisateur n'a que le mot de passe à retenir.
 *  Le sel est propre au serveur et distinct de celui d'identity.age, donc le jeton ne dit rien
 *  de la clé qui déchiffre le coffre. Le serveur n'en garde que l'empreinte. */
export async function deriveToken(password: string, salt: string): Promise<string> {
  const key = await scryptAsync(new TextEncoder().encode(password.normalize('NFKC')), new TextEncoder().encode(`yuzu-auth:${salt}`), {
    N: 2 ** 17,
    r: 8,
    p: 1,
    dkLen: 32,
  })
  return toHex(key)
}

/** Crée la clé du coffre et le fichier identity.age, chiffré par le mot de passe. */
export async function createIdentity(password: string): Promise<{ identity: string; file: Uint8Array }> {
  // X25519 plutôt que la clé hybride post-quantique par défaut : lisible par
  // toutes les versions d'age et par ses autres implémentations (rage…).
  const identity = await generateX25519Identity()
  const recipient = await identityToRecipient(identity)
  const text = `# created: ${new Date().toISOString()}\n# public key: ${recipient}\n${identity}\n`
  const encrypter = new Encrypter()
  encrypter.setPassphrase(password)
  return { identity, file: await encrypter.encrypt(text) }
}

/** Déchiffre identity.age avec le mot de passe et renvoie la clé du coffre. */
export async function unlockIdentity(file: Uint8Array, password: string): Promise<string> {
  const decrypter = new Decrypter()
  decrypter.addPassphrase(password)
  let text: string
  try {
    text = await decrypter.decrypt(file, 'text')
  } catch {
    throw new WrongPassword('mot de passe incorrect')
  }
  const identity = text.split('\n').find((line) => line.startsWith(SECRET_PREFIX))
  if (!identity) throw new Error('identity.age ne contient pas de clé age')
  return identity.trim()
}

/** Coffre déverrouillé : la clé ne vit qu'en mémoire. */
export class Vault {
  private constructor(
    private identity: string,
    private recipient: string,
  ) {}

  static async open(identity: string) {
    return new Vault(identity, await identityToRecipient(identity))
  }

  encrypt(text: string): Promise<Uint8Array> {
    const encrypter = new Encrypter()
    encrypter.addRecipient(this.recipient)
    return encrypter.encrypt(text)
  }

  decrypt(data: Uint8Array): Promise<string> {
    const decrypter = new Decrypter()
    decrypter.addIdentity(this.identity)
    return decrypter.decrypt(data, 'text')
  }
}
