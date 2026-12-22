import { describe, expect, it } from 'vitest'
import { describeRequest, readResponse } from './nativeHttp'

function framed(head: object, body: Uint8Array = new Uint8Array()): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(head))
  const buffer = new Uint8Array(4 + json.length + body.length)
  new DataView(buffer.buffer).setUint32(0, json.length, true)
  buffer.set(json, 4)
  buffer.set(body, 4 + json.length)
  return buffer.buffer
}

describe('describeRequest', () => {
  it('keeps method, address and headers, in ASCII only', () => {
    const { described, body } = describeRequest('https://n.example/api/files/a', {
      method: 'PUT',
      body: new Uint8Array([1, 2]),
      headers: { 'If-Match': '"v1"', Authorization: 'Bearer é' },
    })
    expect(described).toMatch(/^[\x21-\x7e]+$/)
    expect(JSON.parse(decodeURIComponent(described))).toEqual({
      method: 'PUT',
      url: 'https://n.example/api/files/a',
      headers: { 'if-match': '"v1"', authorization: 'Bearer é' },
    })
    expect(body).toEqual(new Uint8Array([1, 2]))
  })

  it('defaults to GET without a body, and encodes a text body', () => {
    expect(JSON.parse(decodeURIComponent(describeRequest('https://n.example/api/auth').described)).method).toBe('GET')
    expect(describeRequest('https://n.example/api/auth').body.length).toBe(0)
    expect(describeRequest('https://n.example/api/setup', { method: 'POST', body: '{}' }).body).toEqual(new Uint8Array([123, 125]))
  })
})

describe('readResponse', () => {
  it('returns status, headers and body', async () => {
    const response = readResponse(framed({ status: 200, headers: { etag: '"v2"' } }, new Uint8Array([7, 8, 9])))
    expect(response.status).toBe(200)
    expect(response.ok).toBe(true)
    expect(response.headers.get('ETag')).toBe('"v2"')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([7, 8, 9]))
  })

  it('returns a conflict and a JSON error as they are', async () => {
    expect(readResponse(framed({ status: 412, headers: {} })).status).toBe(412)
    const missing = readResponse(framed({ status: 404, headers: {} }, new TextEncoder().encode('{"detail":"no vault"}')))
    expect(await missing.json()).toEqual({ detail: 'no vault' })
  })

  it('accepts a status that cannot have a body', () => {
    expect(readResponse(framed({ status: 204, headers: {} })).status).toBe(204)
  })
})
