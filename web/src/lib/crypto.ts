// Encryption in the age format (https://age-encryption.org), so that the files
// stay readable without yuzu:
//   age -d vault-key.age > key.txt        (asks for the password)
//   age -d -i key.txt notes/<id>.md.age

import { scryptAsync } from '@noble/hashes/scrypt.js'
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption'

export class WrongPassword extends Error {}

const SECRET_PREFIX = 'AGE-SECRET-KEY-'

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

export function newSalt(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)))
}

/** Server access token, derived from the password: the user only has the password to remember.
 *  The salt is specific to the server and distinct from the one in vault-key.age, so the token
 *  reveals nothing about the key that decrypts the vault. The server only keeps its hash. */
export async function deriveToken(password: string, salt: string): Promise<string> {
  const key = await scryptAsync(new TextEncoder().encode(password.normalize('NFKC')), new TextEncoder().encode(`yuzu-auth:${salt}`), {
    N: 2 ** 17,
    r: 8,
    p: 1,
    dkLen: 32,
  })
  return toHex(key)
}

/** Creates the vault key and the vault-key.age file, encrypted with the password. */
export async function createVaultKey(password: string): Promise<{ identity: string; file: Uint8Array }> {
  // X25519 rather than the default post-quantum hybrid key: readable by every
  // version of age and by its other implementations (rage…).
  const identity = await generateX25519Identity()
  const recipient = await identityToRecipient(identity)
  const text = `# created: ${new Date().toISOString()}\n# public key: ${recipient}\n${identity}\n`
  const encrypter = new Encrypter()
  encrypter.setPassphrase(password)
  return { identity, file: await encrypter.encrypt(text) }
}

/** Decrypts vault-key.age with the password and returns the vault key. */
export async function unlockVaultKey(file: Uint8Array, password: string): Promise<string> {
  const decrypter = new Decrypter()
  decrypter.addPassphrase(password)
  let text: string
  try {
    text = await decrypter.decrypt(file, 'text')
  } catch {
    throw new WrongPassword('wrong password')
  }
  const identity = text.split('\n').find((line) => line.startsWith(SECRET_PREFIX))
  if (!identity) throw new Error('vault-key.age does not contain an age key')
  return identity.trim()
}

/** Unlocked vault: the key only lives in memory. */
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
