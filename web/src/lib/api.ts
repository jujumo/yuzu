// Client HTTP du dépôt de fichiers chiffrés.

export class Offline extends Error {}
export class Unauthorized extends Error {}

export interface RemoteFile {
  data: Uint8Array
  version: string
}

export interface Api {
  list(): Promise<{ id: string; version: string }[]>
  /** null si le fichier n'existe pas sur le serveur. */
  get(id: string): Promise<RemoteFile | null>
  /** base = version sur laquelle l'écriture est basée, null pour une création.
   *  Renvoie la nouvelle version, ou null si le serveur signale un conflit. */
  put(id: string, data: Uint8Array, base: string | null): Promise<string | null>
  /** Renvoie false si le serveur signale un conflit. Une note déjà absente compte comme supprimée. */
  remove(id: string, base: string): Promise<boolean>
}

const etagOf = (response: Response) => (response.headers.get('ETag') ?? '').replaceAll('"', '')

const toBase64 = (data: Uint8Array) => btoa(Array.from(data, (byte) => String.fromCharCode(byte)).join(''))

export class HttpApi implements Api {
  /** Jeton d'accès, dérivé du mot de passe (voir deriveToken). */
  token = ''

  constructor(private baseUrl = '') {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      response = await fetch(this.baseUrl + path, {
        ...init,
        cache: 'no-store',
        headers: { ...init.headers, Authorization: `Bearer ${this.token}` },
      })
    } catch {
      throw new Offline('serveur injoignable')
    }
    if (response.status === 401) throw new Unauthorized('accès refusé par le serveur')
    if (response.status === 429) throw new Error('Trop de tentatives : réessaie dans une minute.')
    if (response.status >= 500) throw new Offline(`erreur serveur ${response.status}`)
    return response
  }

  private static fail(response: Response): never {
    throw new Error(`réponse inattendue du serveur : ${response.status}`)
  }

  private async getFile(path: string): Promise<RemoteFile | null> {
    const response = await this.request(path)
    if (response.status === 404) return null
    if (!response.ok) HttpApi.fail(response)
    return { data: new Uint8Array(await response.arrayBuffer()), version: etagOf(response) }
  }

  private async putFile(path: string, data: Uint8Array, base: string | null): Promise<string | null> {
    const condition: Record<string, string> = base === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${base}"` }
    const response = await this.request(path, { method: 'PUT', body: data as BodyInit, headers: condition })
    if (response.status === 412) return null
    if (!response.ok) HttpApi.fail(response)
    return etagOf(response)
  }

  async list() {
    const response = await this.request('/api/files')
    if (!response.ok) HttpApi.fail(response)
    return (await response.json()) as { id: string; version: string }[]
  }

  get(id: string) {
    return this.getFile(`/api/files/${id}`)
  }

  put(id: string, data: Uint8Array, base: string | null) {
    return this.putFile(`/api/files/${id}`, data, base)
  }

  async remove(id: string, base: string) {
    const response = await this.request(`/api/files/${id}`, { method: 'DELETE', headers: { 'If-Match': `"${base}"` } })
    if (response.status === 412) return false
    if (!response.ok && response.status !== 404) HttpApi.fail(response)
    return true
  }

  getIdentity() {
    return this.getFile('/api/identity')
  }

  /** Sel avec lequel dériver le jeton d'accès ; null si le serveur n'a pas encore de coffre. */
  async getSalt(): Promise<string | null> {
    const response = await this.request('/api/auth')
    if (response.status === 404) return null
    if (!response.ok) HttpApi.fail(response)
    return ((await response.json()) as { salt: string }).salt
  }

  /** Crée le coffre sur le serveur. Renvoie false s'il en existe déjà un. */
  async setup(salt: string, token: string, identity: Uint8Array) {
    const response = await this.request('/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ salt, token, identity: toBase64(identity) }),
    })
    if (response.status === 409) return false
    if (!response.ok) HttpApi.fail(response)
    return true
  }
}
