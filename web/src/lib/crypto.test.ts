import { expect, it } from 'vitest'
import { createVaultKey, deriveToken, newSalt, unlockVaultKey, Vault, WrongPassword } from './crypto'
import { bodyOf, newId, newNoteText, titleOf, withTitleSuffix } from './notes'

it('encrypts and decrypts with the password-protected key', async () => {
  const { identity, file } = await createVaultKey('correct horse')
  expect(identity).toMatch(/^AGE-SECRET-KEY-1/)
  expect(await unlockVaultKey(file, 'correct horse')).toBe(identity)
  await expect(unlockVaultKey(file, 'wrong')).rejects.toBeInstanceOf(WrongPassword)

  const vault = await Vault.open(identity)
  const encrypted = await vault.encrypt('# Note\n\nstar ★')
  expect(new TextDecoder().decode(encrypted.slice(0, 21))).toBe('age-encryption.org/v1')
  expect(await vault.decrypt(encrypted)).toBe('# Note\n\nstar ★')
}, 30_000)

it('derives the access token from the password and the salt', async () => {
  const salt = newSalt()
  expect(salt).toMatch(/^[0-9a-f]{32}$/)
  const token = await deriveToken('correct horse', salt)
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  expect(await deriveToken('correct horse', salt)).toBe(token)
  expect(await deriveToken('other', salt)).not.toBe(token)
  expect(await deriveToken('correct horse', newSalt())).not.toBe(token)
}, 30_000)

it('reads the title and body of a note', () => {
  expect(titleOf('---\ntitle: Recipe\n---\n\nbody')).toBe('Recipe')
  expect(bodyOf('---\ntitle: Recipe\n---\n\nbody')).toBe('\nbody')
  expect(titleOf('# Title\n\ntext')).toBe('Title')
  expect(titleOf('just some text')).toBe('just some text')
  expect(titleOf('')).toBe('Untitled')
  expect(titleOf(newNoteText())).toBe('New note')
  expect(titleOf(withTitleSuffix('---\ntitle: Recipe\n---\nbody', '(conflict)'))).toBe('Recipe (conflict)')
  expect(withTitleSuffix('# Title\n', '(conflict)')).toBe('---\ntitle: Title (conflict)\n---\n\n# Title\n')
  expect(newId()).toMatch(/^[0-9a-f]{32}$/)
})
