import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appDownloads, normalizeServerUrl, rememberServer, serverUrl } from './server'

describe('serverUrl', () => {
  beforeEach(() => {
    const items = new Map<string, string>()
    vi.stubGlobal('location', { origin: 'https://page.example' })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('webapp: always the server the page came from', () => {
    rememberServer('https://other.example', true)
    expect(serverUrl(false)).toBe('https://page.example')
  })

  it('webapp: remembers nothing', () => {
    rememberServer('https://other.example', false)
    expect(serverUrl(true)).toBeNull()
  })

  it('application: unknown until it is set, then remembered', () => {
    expect(serverUrl(true)).toBeNull()
    rememberServer('https://notes.example', true)
    expect(serverUrl(true)).toBe('https://notes.example')
  })
})

describe('normalizeServerUrl', () => {
  it.each([
    ['notes.example', 'https://notes.example'],
    [' https://Notes.example/ ', 'https://notes.example'],
    ['localhost:8443', 'https://localhost:8443'],
    ['https://notes.example:443', 'https://notes.example'],
  ])('%s -> %s', (input, expected) => expect(normalizeServerUrl(input, false)).toBe(expected))

  it.each(['', 'https://', 'not a host', 'ftp://notes.example', 'notes.example/yuzu', 'https://notes.example/?a=1', 'https://me:pw@notes.example'])(
    'refuses "%s"',
    (input) => expect(() => normalizeServerUrl(input, true)).toThrow(),
  )

  it('accepts plain HTTP in debug builds only', () => {
    expect(normalizeServerUrl('http://192.168.1.10:8000', true)).toBe('http://192.168.1.10:8000')
    expect(() => normalizeServerUrl('http://192.168.1.10:8000', false)).toThrow(/https/)
  })
})

describe('appDownloads', () => {
  it('offers each application in its two builds', () => {
    expect(appDownloads().map((offer) => [offer.os, offer.path, offer.debugPath])).toEqual([
      ['windows', '/download/yuzu-windows.zip', '/download/yuzu-windows-debug.zip'],
      ['android', '/download/yuzu-android.apk', '/download/yuzu-android-debug.apk'],
      ['linux', '/download/yuzu-linux.AppImage', '/download/yuzu-linux-debug.AppImage'],
      ['linux', '/download/yuzu-linux.tar.gz', '/download/yuzu-linux-debug.tar.gz'],
      ['linux', '/download/yuzu-linux-arm64.AppImage', '/download/yuzu-linux-arm64-debug.AppImage'],
      ['linux', '/download/yuzu-linux-arm64.tar.gz', '/download/yuzu-linux-arm64-debug.tar.gz'],
    ])
  })
})
