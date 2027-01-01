import { expect, test } from 'vitest'
import { ago } from './ago'

const MINUTE = 60_000

test('ago rounds down to the largest unit', () => {
  expect(ago(0, 59_000)).toBe('just now')
  expect(ago(0, 10 * MINUTE)).toBe('10 min ago')
  expect(ago(0, 59 * MINUTE)).toBe('59 min ago')
  expect(ago(0, 150 * MINUTE)).toBe('2 h ago')
  expect(ago(0, 49 * 60 * MINUTE)).toBe('2 d ago')
})

test('ago takes a clock that went back as now', () => {
  expect(ago(5 * MINUTE, 0)).toBe('just now')
})
