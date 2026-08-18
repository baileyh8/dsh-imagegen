import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ImagegenDownloadAccess, prepareImagegenDownloadKey, prepareImagegenDownloadRoot } from './lib/download.js'

const root = await mkdtemp(join(tmpdir(), 'dsh-imagegen-download-'))
try {
  const downloadRoot = await prepareImagegenDownloadRoot(join(root, 'files'))
  const file = join(downloadRoot, 'generated.png')
  const bytes = Buffer.from([137, 80, 78, 71])
  await writeFile(file, bytes)
  const access = new ImagegenDownloadAccess(Buffer.alloc(32, 7), { root: downloadRoot, webUrl: 'http://127.0.0.1:3080' })
  const url = access.urlFor(file, { root: downloadRoot, filename: 'generated.png', mimeType: 'image/png', bytes: bytes.length })
  assert.match(url, /^http:\/\/127\.0\.0\.1:3080\/_dsh\/imagegen\/download\/.+\?download=1$/u)

  const response = { headers: {}, body: undefined, statusCode: undefined, headersSent: false, setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = value; this.headersSent = true }, destroy() { this.destroyed = true } }
  await access.handle({ method: 'GET', url: new URL(url).pathname + new URL(url).search }, response)
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['Content-Type'], 'image/png')
  assert.equal(response.headers['Content-Disposition'].startsWith('attachment;'), true)
  assert.deepEqual(response.body, bytes)
  assert.match(url, /eyJ2Ijox/u)

  const headResponse = { headers: {}, statusCode: undefined, setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = value } }
  await access.handle({ method: 'HEAD', url: new URL(url).pathname + new URL(url).search }, headResponse)
  assert.equal(headResponse.statusCode, 200)
  assert.equal(headResponse.headers['Content-Length'], String(bytes.length))
  assert.equal(headResponse.body, undefined)

  const methodResponse = { headers: {}, statusCode: undefined, setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = value } }
  await access.handle({ method: 'POST', url: new URL(url).pathname }, methodResponse)
  assert.equal(methodResponse.statusCode, 405)

  const badResponse = { headers: {}, setHeader() {}, end(value) { this.body = value }, statusCode: undefined }
  await access.handle({ method: 'GET', url: '/_dsh/imagegen/download/not-a-token' }, badResponse)
  assert.equal(badResponse.statusCode, 404)

  const expiredRoot = await mkdtemp(join(tmpdir(), 'dsh-imagegen-expired-'))
  const expiredFiles = await prepareImagegenDownloadRoot(join(expiredRoot, 'files'))
  const expiredFile = join(expiredFiles, 'expired.png')
  await writeFile(expiredFile, bytes)
  let clock = 1_000_000
  const expiredAccess = new ImagegenDownloadAccess(Buffer.alloc(32, 8), { root: expiredFiles, now: () => clock, ttlMs: 60_000 })
  const expiredUrl = expiredAccess.urlFor(expiredFile, { root: expiredFiles, filename: 'expired.png', mimeType: 'image/png', bytes: bytes.length })
  clock += 60_000
  const expiredResponse = { statusCode: undefined, setHeader() {}, end(value) { this.body = value } }
  const expiredParsed = new URL(expiredUrl, 'http://dsh-imagegen.test')
  await expiredAccess.handle({ method: 'GET', url: expiredParsed.pathname + expiredParsed.search }, expiredResponse)
  assert.equal(expiredResponse.statusCode, 404)
  await rm(expiredRoot, { recursive: true, force: true })

  const symlinkRoot = await mkdtemp(join(tmpdir(), 'dsh-imagegen-symlink-'))
  const symlinkFiles = await prepareImagegenDownloadRoot(join(symlinkRoot, 'files'))
  const outside = join(symlinkRoot, 'outside.png')
  await writeFile(outside, bytes)
  await symlink(outside, join(symlinkFiles, 'link.png'))
  const symlinkAccess = new ImagegenDownloadAccess(Buffer.alloc(32, 9), { root: symlinkFiles })
  const symlinkUrl = symlinkAccess.urlFor(join(symlinkFiles, 'link.png'), { root: symlinkFiles, filename: 'link.png', mimeType: 'image/png', bytes: bytes.length })
  const symlinkResponse = { statusCode: undefined, setHeader() {}, end(value) { this.body = value } }
  const symlinkParsed = new URL(symlinkUrl, 'http://dsh-imagegen.test')
  await symlinkAccess.handle({ method: 'GET', url: symlinkParsed.pathname + symlinkParsed.search }, symlinkResponse)
  assert.equal(symlinkResponse.statusCode, 404)
  await rm(symlinkRoot, { recursive: true, force: true })

  const keyRoot = await mkdtemp(join(tmpdir(), 'dsh-imagegen-key-'))
  const key = await prepareImagegenDownloadKey(keyRoot)
  assert.equal(key.length, 32)
  assert.deepEqual(await prepareImagegenDownloadKey(keyRoot), key)
  const keyPath = join(keyRoot, 'download-access.key')
  const keyStat = await (await import('node:fs/promises')).stat(keyPath)
  assert.equal(keyStat.mode & 0o777, 0o600)
  await chmod(keyRoot, 0o755)
  assert.deepEqual(await prepareImagegenDownloadKey(keyRoot), key)
  const tightened = await (await import('node:fs/promises')).stat(keyRoot)
  assert.equal(tightened.mode & 0o777, 0o700)
  await rm(keyRoot, { recursive: true, force: true })
  console.log('dsh-imagegen signed download checks passed')
} finally {
  await rm(root, { recursive: true, force: true })
}
