import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises'
import fsConstants from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'

export const IMAGEGEN_DOWNLOAD_ROUTE_PREFIX = '/_dsh/imagegen/download'
export const DEFAULT_IMAGEGEN_DOWNLOAD_TTL_MS = 24 * 60 * 60 * 1000
const KEY_BYTES = 32
const TOKEN_VERSION = 1
const MAX_TOKEN_LENGTH = 16 * 1024
const MAX_FILENAME_LENGTH = 160
const MIME_BY_EXTENSION = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
])

export function defaultImagegenStateRoot() {
  return process.env.DSH_HOME
    ? join(process.env.DSH_HOME, 'cache', 'dsh-imagegen')
    : join(process.env.HOME || '.', '.dsh', 'cache', 'dsh-imagegen')
}

export function defaultImagegenDownloadRoot() {
  return join(defaultImagegenStateRoot(), 'files')
}

export async function prepareImagegenDownloadRoot(root = defaultImagegenDownloadRoot()) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const info = await lstat(root)
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('imagegen download root is not a real directory')
  await chmod(root, 0o700)
  return resolve(root)
}

async function readKeyFile(path) {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('imagegen download key is not a regular file')
  const key = await readFile(path)
  if (key.length !== KEY_BYTES) throw new Error('imagegen download key has an invalid length')
  await chmod(path, 0o600)
  return key
}

export async function prepareImagegenDownloadKey(root = defaultImagegenStateRoot()) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const rootInfo = await lstat(root)
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error('imagegen download key root is not a real directory')
  await chmod(root, 0o700)
  const path = join(root, 'download-access.key')
  try {
    return await readKeyFile(path)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const candidate = randomBytes(KEY_BYTES)
  try {
    await writeFile(path, candidate, { flag: 'wx', mode: 0o600 })
    return candidate
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    return readKeyFile(path)
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWithin(root, path) {
  const rel = relative(root, path)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function safeEqual(left, right) {
  return left.length === right.length && timingSafeEqual(left, right)
}

function mac(key, encoded) {
  return createHmac('sha256', key).update(encoded).digest()
}

function encodeToken(payload, key) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = mac(key, encoded).toString('base64url')
  return `${encoded}.${signature}`
}

function validFilename(filename) {
  return typeof filename === 'string'
    && filename.length > 0
    && filename.length <= MAX_FILENAME_LENGTH
    && !filename.includes('\0')
    && !filename.includes('/')
    && !filename.includes('\\')
    && basename(filename) === filename
}

function decodeToken(token, key, now, maxTtlMs) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return undefined
  const parts = token.split('.')
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '') return undefined
  const [encoded, signature] = parts
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]+$/.test(signature)) return undefined
  let received
  try {
    received = Buffer.from(signature, 'base64url')
  } catch (_error) {
    return undefined
  }
  if (!safeEqual(mac(key, encoded), received)) return undefined
  let payload
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch (_error) {
    return undefined
  }
  if (!isRecord(payload)
    || payload.v !== TOKEN_VERSION
    || !validFilename(payload.filename)
    || typeof payload.mimeType !== 'string'
    || typeof payload.bytes !== 'number'
    || !Number.isSafeInteger(payload.bytes)
    || payload.bytes < 0
    || typeof payload.iat !== 'number'
    || !Number.isSafeInteger(payload.iat)
    || typeof payload.exp !== 'number'
    || !Number.isSafeInteger(payload.exp)
    || payload.exp <= payload.iat
    || payload.exp - payload.iat > maxTtlMs
    || now >= payload.exp) return undefined
  const expectedMime = MIME_BY_EXTENSION.get(extname(payload.filename).toLowerCase())
  if (expectedMime === undefined || expectedMime !== payload.mimeType) return undefined
  return payload
}

async function assertNoSymlinkPath(root, path) {
  const rootInfo = await lstat(root)
  if ((rootInfo.mode & 0o777) !== 0o700) throw new Error('imagegen download root permissions are too broad')
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error('imagegen download root is not a real directory')
  if (!isWithin(root, path)) throw new Error('imagegen download path escaped its managed root')
  const filename = basename(path)
  if (!validFilename(filename)) throw new Error('imagegen download filename is malformed')
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('imagegen download path is not a regular file')
  return info
}

function sameFile(opened, current) {
  if (opened.dev === 0 || current.dev === 0 || opened.ino === 0 || current.ino === 0) return true
  return opened.dev === current.dev && opened.ino === current.ino
}

async function openVerifiedArtifact(root, payload) {
  const path = join(root, payload.filename)
  await assertNoSymlinkPath(root, path)
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
  const handle = await open(path, fsConstants.O_RDONLY | noFollow)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size !== payload.bytes) throw new Error('generated image no longer matches its download descriptor')
    const current = await lstat(path)
    if (current.isSymbolicLink() || !current.isFile() || !sameFile(info, current)) {
      throw new Error('generated image changed while it was being opened')
    }
    await assertNoSymlinkPath(root, path)
    return handle
  } catch (error) {
    await handle.close().catch(() => {})
    throw error
  }
}

function asciiFilename(filename) {
  const fallback = filename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, MAX_FILENAME_LENGTH)
  return fallback || 'generated-image.png'
}

function contentDisposition(filename, download) {
  const mode = download ? 'attachment' : 'inline'
  return `${mode}; filename="${asciiFilename(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

function sendError(res, status, message) {
  if (res.headersSent) {
    res.destroy?.()
    return
  }
  res.statusCode = status
  res.setHeader?.('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader?.('Cache-Control', 'no-store')
  res.end?.(message)
}

export class ImagegenDownloadAccess {
  constructor(key, { root, routePrefix = IMAGEGEN_DOWNLOAD_ROUTE_PREFIX, webUrl = '', ttlMs = DEFAULT_IMAGEGEN_DOWNLOAD_TTL_MS, now = () => Date.now() } = {}) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new Error('imagegen download key must be 32 bytes')
    if (typeof root !== 'string' || !isAbsolute(root)) throw new Error('imagegen download root must be absolute')
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 60_000 || ttlMs > 30 * 24 * 60 * 60 * 1000) throw new Error('imagegen download TTL is invalid')
    this.key = key
    this.root = resolve(root)
    this.routePrefix = routePrefix.replace(/\/$/, '')
    this.webUrl = webUrl.replace(/\/$/, '')
    this.ttlMs = ttlMs
    this.now = now
  }

  urlFor(filePath, { root, filename = basename(filePath), mimeType = 'image/png', bytes } = {}) {
    const resolvedRoot = resolve(root || '')
    const resolvedPath = resolve(filePath || '')
    if (resolvedRoot !== this.root || resolvedPath !== join(this.root, filename) || !validFilename(filename)) {
      throw new Error('cannot mint an imagegen download URL outside its managed root')
    }
    if (MIME_BY_EXTENSION.get(extname(filename).toLowerCase()) !== mimeType) throw new Error('unsupported imagegen download MIME type')
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('imagegen download byte count is invalid')
    const iat = this.now()
    const exp = iat + this.ttlMs
    const token = encodeToken({ v: TOKEN_VERSION, filename, mimeType, bytes, iat, exp }, this.key)
    return `${this.webUrl}${this.routePrefix}/${token}?download=1`
  }

  async handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader?.('Allow', 'GET, HEAD')
      sendError(res, 405, 'Method Not Allowed')
      return
    }
    let token
    let download
    try {
      const parsed = new URL(req.url || '/', 'http://dsh-imagegen.local')
      const prefix = `${this.routePrefix}/`
      if (!parsed.pathname.startsWith(prefix)) {
        sendError(res, 404, 'Not Found')
        return
      }
      token = parsed.pathname.slice(prefix.length)
      download = parsed.searchParams.get('download') === '1'
    } catch (_error) {
      sendError(res, 400, 'Bad Request')
      return
    }
    const payload = decodeToken(token, this.key, this.now(), this.ttlMs)
    if (payload === undefined) {
      sendError(res, 404, 'Not Found')
      return
    }
    let handle
    try {
      handle = await openVerifiedArtifact(this.root, payload)
      res.statusCode = 200
      res.setHeader?.('Content-Type', payload.mimeType)
      res.setHeader?.('Content-Length', String(payload.bytes))
      res.setHeader?.('Content-Disposition', contentDisposition(payload.filename, download))
      res.setHeader?.('X-Content-Type-Options', 'nosniff')
      res.setHeader?.('Cache-Control', 'private, no-store, max-age=0')
      if (req.method === 'HEAD') {
        res.end?.()
      } else if (typeof res.write === 'function' && typeof handle.createReadStream === 'function') {
        await pipeline(handle.createReadStream({ autoClose: false }), res)
      } else {
        const data = await handle.readFile()
        if (data.byteLength !== payload.bytes) throw new Error('generated image changed while being read')
        res.end?.(data)
      }
    } catch (_error) {
      sendError(res, 404, 'Generated image is unavailable')
    } finally {
      await handle?.close().catch(() => {})
    }
  }

  attach(ctx) {
    return ctx.inject(['webServer'], webCtx => {
      webCtx.effect(() => webCtx.webServer.register({
        kind: 'prefix',
        path: this.routePrefix,
        handler: (req, res) => this.handle(req, res),
      }), 'dsh-imagegen: download route')
    })
  }
}
