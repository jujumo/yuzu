// How an HTTP request and its response travel between the webview and the
// application's Rust side (app/native/src/http.rs), which sends it for real.

/** A request the way HttpApi makes them, described for the Rust side. */
export function describeRequest(url: string, init: RequestInit = {}) {
  const headers = Object.fromEntries(new Headers(init.headers).entries())
  // percent-encoded JSON: it travels in a header, which only takes ASCII
  const described = encodeURIComponent(JSON.stringify({ method: init.method ?? 'GET', url, headers }))
  const body = init.body ?? new Uint8Array()
  if (typeof body !== 'string' && !(body instanceof Uint8Array)) throw new Error('unsupported request body')
  return { described, body: typeof body === 'string' ? new TextEncoder().encode(body) : body }
}

/** The response comes back as one buffer: head length (4 bytes, little endian), head as JSON, body. */
export function readResponse(framed: ArrayBuffer): Response {
  const headLength = new DataView(framed).getUint32(0, true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(framed, 4, headLength))) as {
    status: number
    headers: Record<string, string>
  }
  const body = framed.slice(4 + headLength)
  // a Response refuses a body with these statuses, even an empty one
  const bodiless = [204, 205, 304].includes(head.status)
  return new Response(bodiless ? null : body, { status: head.status, headers: head.headers })
}
