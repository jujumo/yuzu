import { expect, it } from 'vitest'
import { createIdentity, deriveToken, newSalt, unlockIdentity, Vault, WrongPassword } from './crypto'
import { bodyOf, newId, newNoteText, titleOf, withTitleSuffix } from './notes'

it('chiffre et déchiffre avec la clé protégée par mot de passe', async () => {
  const { identity, file } = await createIdentity('correct horse')
  expect(identity).toMatch(/^AGE-SECRET-KEY-1/)
  expect(await unlockIdentity(file, 'correct horse')).toBe(identity)
  await expect(unlockIdentity(file, 'faux')).rejects.toBeInstanceOf(WrongPassword)

  const vault = await Vault.open(identity)
  const encrypted = await vault.encrypt('# Note\n\nétoile ★')
  expect(new TextDecoder().decode(encrypted.slice(0, 21))).toBe('age-encryption.org/v1')
  expect(await vault.decrypt(encrypted)).toBe('# Note\n\nétoile ★')
}, 30_000)

it('dérive le jeton d\'accès du mot de passe et du sel', async () => {
  const salt = newSalt()
  expect(salt).toMatch(/^[0-9a-f]{32}$/)
  const token = await deriveToken('correct horse', salt)
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  expect(await deriveToken('correct horse', salt)).toBe(token)
  expect(await deriveToken('autre', salt)).not.toBe(token)
  expect(await deriveToken('correct horse', newSalt())).not.toBe(token)
}, 30_000)

it('lit le titre et le corps d\'une note', () => {
  expect(titleOf('---\ntitle: Recette\n---\n\ncorps')).toBe('Recette')
  expect(bodyOf('---\ntitle: Recette\n---\n\ncorps')).toBe('\ncorps')
  expect(titleOf('# Titre\n\ntexte')).toBe('Titre')
  expect(titleOf('juste du texte')).toBe('juste du texte')
  expect(titleOf('')).toBe('Sans titre')
  expect(titleOf(newNoteText())).toBe('Nouvelle note')
  expect(titleOf(withTitleSuffix('---\ntitle: Recette\n---\ncorps', '(conflit)'))).toBe('Recette (conflit)')
  expect(withTitleSuffix('# Titre\n', '(conflit)')).toBe('---\ntitle: Titre (conflit)\n---\n\n# Titre\n')
  expect(newId()).toMatch(/^[0-9a-f]{32}$/)
})
