/**
 * @dsh-external/dsh-imagegen — text-to-image Tool with durable chat images.
 *
 * The Host side keeps two separate representations deliberately:
 * - imageRefs are session-authorized durable attachments used by ImageGallery;
 * - paths are ordinary local filesystem output, retained in the text result;
 * - downloads are short-lived signed capability URLs served by this plugin.
 *
 * @module @dsh-external/dsh-imagegen
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { join as joinPath, resolve as resolvePath } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { ImagegenDownloadAccess, prepareImagegenDownloadKey, prepareImagegenDownloadRoot } from './download.js'

export const name = '@dsh-external/dsh-imagegen'
export const inject = ['tools', 'attachments']

const DEFAULT_BASE_URL = 'http://127.0.0.1:10100/v1'
const DEFAULT_MODEL = 'gpt-image-2'
const DEFAULT_OUTPUT_DIR = process.env.DSH_HOME
  ? `${process.env.DSH_HOME}/imagegen`
  : `${process.env.HOME || '.'}/.dsh/imagegen`

export const Config = z.object({
  baseURL: z.string().default(DEFAULT_BASE_URL)
    .description('OpenAI-compatible endpoint base URL; /images/generations is appended'),
  apiKey: z.string().role('secret').default('')
    .description('Optional API key; the local proxy does not require one'),
  installationId: z.string().default('')
    .description('Optional Codex installation id forwarded to a compatible local proxy'),
  accountId: z.string().default('')
    .description('Optional ChatGPT account id forwarded to a compatible local proxy'),
  model: z.string().default(DEFAULT_MODEL)
    .description('Image generation model id, e.g. gpt-image-2'),
  outputDir: z.string().default(DEFAULT_OUTPUT_DIR)
    .description('Fallback directory when the current session has no working directory'),
  size: z.string().default('1024x1024')
    .description('Default output size, e.g. 1024x1024'),
  timeoutMs: z.number().step(1).min(1000).max(300000).default(120000),
  maxBytes: z.number().step(1).min(1).max(256 * 1024 * 1024).default(50 * 1024 * 1024),
  maxImages: z.number().step(1).min(1).max(16).default(4)
    .description('Maximum number of images accepted from one response'),
  webUrl: z.string().default(process.env.DSH_WEB_URL || 'http://127.0.0.1:3080')
    .description('Browser URL used to build signed download links'),
  allowedImageOrigins: z.array(z.string()).default([])
    .description('Exact HTTP(S) origins allowed for provider image URLs; empty disables URL images'),
})

const TOOL_DESCRIPTION = 'Generate an image from a text prompt via the configured image endpoint. ' +
  'Saves one or more generated image files in the session working directory and returns their paths. ' +
  'Use for image creation, illustration, diagram generation, or any text-to-image request.'

function imageFormat(bytes, fallbackMime = 'unknown') {
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mimeType: 'image/png', extension: 'png' }
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' }
  }
  if (bytes.length >= 6 && (bytes.toString('ascii', 0, 6) === 'GIF87a' || bytes.toString('ascii', 0, 6) === 'GIF89a')) {
    return { mimeType: 'image/gif', extension: 'gif' }
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' }
  }
  throw new Error(`generate_image: unsupported or invalid image media type ${fallbackMime}`)
}

function isPrivateAddress(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host.startsWith('::ffff:')) return isPrivateAddress(host.slice('::ffff:'.length))
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const version = isIP(host)
  if (version === 4) {
    const octets = host.split('.').map(Number)
    const [a, b] = octets
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0) || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (version === 6) {
    return host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd')
      || host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')
      || host.startsWith('2001:db8:')
  }
  return false
}

async function validateImageOrigin(value, allowedOrigins) {
  let parsed
  try {
    parsed = new URL(value)
  } catch (_error) {
    throw new Error('generate_image: image URL is invalid')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('generate_image: image URL must use HTTP(S)')
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
    throw new Error('generate_image: image URL credentials and non-default ports are not allowed')
  }
  if (allowedOrigins.length === 0 || !allowedOrigins.includes(parsed.origin)) {
    throw new Error('generate_image: image URL origin is not allowlisted')
  }
  if (isPrivateAddress(parsed.hostname)) {
    throw new Error('generate_image: image URL points to a private or local address')
  }
  let addresses
  try {
    addresses = await lookup(parsed.hostname, { all: true, verbatim: true })
  } catch (_error) {
    throw new Error('generate_image: image URL hostname could not be resolved')
  }
  if (addresses.length === 0 || addresses.some(address => isPrivateAddress(address.address))) {
    throw new Error('generate_image: image URL resolves to a private or local address')
  }
  return parsed
}

function validBase64(value) {
  return /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 !== 1
}

async function readRemoteImage(remote, controller, remainingBytes) {
  const response = await fetch(remote, { signal: controller.signal, redirect: 'error' })
  if (!response.ok) throw new Error(`generate_image: image download HTTP ${response.status}`)
  const contentLength = Number(response.headers?.get?.('content-length'))
  if (Number.isSafeInteger(contentLength) && contentLength > remainingBytes) {
    throw new Error('generate_image: remote image exceeds the byte limit')
  }
  const reader = response.body?.getReader()
  if (reader === undefined) throw new Error('generate_image: image response has no body')
  const chunks = []
  let received = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      received += chunk.value.byteLength
      if (received > remainingBytes) throw new Error('generate_image: remote image exceeds the byte limit')
      chunks.push(Buffer.from(chunk.value))
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, received)
}

async function writeNewFile(path, bytes) {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
}

export async function apply(ctx, config = {}) {
  const resolved = {
    baseURL: (config.baseURL || DEFAULT_BASE_URL).replace(/\/$/, ''),
    apiKey: config.apiKey || '',
    installationId: config.installationId || '',
    accountId: config.accountId || '',
    model: config.model || DEFAULT_MODEL,
    outputDir: config.outputDir || DEFAULT_OUTPUT_DIR,
    size: config.size || '1024x1024',
    timeoutMs: config.timeoutMs ?? 120000,
    maxBytes: Math.min(config.maxBytes ?? 50 * 1024 * 1024, 256 * 1024 * 1024),
    maxImages: Math.min(config.maxImages ?? 4, 16),
    allowedImageOrigins: Array.isArray(config.allowedImageOrigins) ? [...config.allowedImageOrigins] : [],
    webUrl: (config.webUrl || process.env.DSH_WEB_URL || 'http://127.0.0.1:3080').replace(/\/$/, ''),
  }
  const downloadRoot = await prepareImagegenDownloadRoot()
  const downloadAccess = new ImagegenDownloadAccess(await prepareImagegenDownloadKey(), {
    root: downloadRoot,
    webUrl: resolved.webUrl,
  })
  downloadAccess.attach(ctx)

  const codexHeaders = () => ({
    'content-type': 'application/json',
    ...(resolved.apiKey === '' ? {} : { authorization: `Bearer ${resolved.apiKey}` }),
    originator: 'dsh-imagegen',
    'x-client-request-id': globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    ...(resolved.installationId === '' ? {} : { 'x-codex-installation-id': resolved.installationId }),
    ...(resolved.accountId === '' ? {} : { 'chatgpt-account-id': resolved.accountId }),
    'x-codex-beta-features': 'image-generation,gpt-image-2',
    'x-codex-turn-metadata': JSON.stringify({ capabilities: ['image_generation'] }),
  })

  ctx.tools.register(defineTool({
    name: 'generate_image',
    description: TOOL_DESCRIPTION,
    parameters: {
      prompt: { type: 'string', required: true, description: 'The image to generate, described in detail.' },
      size: { type: 'string', description: `Output size; default ${resolved.size}.` },
      n: { type: 'integer', description: 'Number of images to generate; default 1.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          paths: { type: 'array', items: { type: 'string' }, required: true },
          downloads: {
            type: 'array', required: true,
            items: { type: 'object', additionalProperties: false, properties: {
              attachmentId: { type: 'string' }, name: { type: 'string', required: true }, url: { type: 'string', required: true },
            } },
          },
          imageRefs: {
            type: 'array', items: { type: 'object', additionalProperties: false, properties: {
              attachmentId: { type: 'string', required: true }, mediaType: { type: 'string', required: true },
              bytes: { type: 'integer', required: true }, width: { type: 'integer', required: true },
              height: { type: 'integer', required: true }, name: { type: 'string' },
            } },
          },
          message: { type: 'string', required: true },
        },
      },
      render: (_args, value) => {
        const parts = []
        if (Array.isArray(value?.imageRefs)) {
          for (const ref of value.imageRefs) {
            if (ref?.attachmentId !== undefined) parts.push({ type: 'image', attachment: ref })
          }
        }
        parts.push({ type: 'text', text: value?.message ?? '' })
        return parts
      },
      presentationMeta: (_args, value) => ({
        $dshImagegen: { downloads: Array.isArray(value?.downloads) ? value.downloads : [] },
      }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    execute: async (args, exec) => {
      const input = args || {}
      const prompt = typeof input.prompt === 'string' && input.prompt.trim() !== ''
        ? input.prompt.trim()
        : (() => { throw new Error('generate_image: prompt is required') })()
      const size = typeof input.size === 'string' && input.size !== '' ? input.size : resolved.size
      if (input.n !== undefined && (!Number.isInteger(input.n) || input.n < 1)) {
        throw new Error('generate_image: n must be a positive integer')
      }
      const n = input.n === undefined ? 1 : Math.min(input.n, resolved.maxImages)
      const sessionCwd = exec?.agent?.session?.header?.cwd
      const outputDir = resolvePath(typeof sessionCwd === 'string' && sessionCwd !== '' ? sessionCwd : resolved.outputDir)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), resolved.timeoutMs)
      const createdFiles = []
      try {
        const response = await fetch(`${resolved.baseURL}/images/generations`, {
          method: 'POST', headers: codexHeaders(), body: JSON.stringify({ model: resolved.model, prompt, size, n }), signal: controller.signal,
        })
        if (!response.ok) {
          const text = await response.text().catch(() => '')
          throw new Error(`generate_image: HTTP ${response.status} ${text.slice(0, 300)}`)
        }
        const payload = await response.json()
        const items = Array.isArray(payload?.data) ? payload.data : []
        if (items.length === 0) throw new Error('generate_image: no image returned')
        if (items.length > resolved.maxImages) {
          throw new Error(`generate_image: response contains ${items.length} images, over the ${resolved.maxImages}-image limit`)
        }
        const { mkdir } = await import('node:fs/promises')
        const { randomUUID } = await import('node:crypto')
        await mkdir(outputDir, { recursive: true })
        const paths = []
        const downloads = []
        const imageRefs = []
        let totalBytes = 0
        for (const item of items) {
          const encoded = item?.b64_json ?? item?.url ?? null
          if (typeof encoded !== 'string') continue
          let bytes
          if (item.b64_json !== undefined) {
            if (!validBase64(encoded)) throw new Error('generate_image: image base64 is invalid')
            const remaining = resolved.maxBytes - totalBytes
            if (encoded.length > Math.ceil((remaining + 2) * 4 / 3)) throw new Error('generate_image: encoded image exceeds the byte limit')
            bytes = Buffer.from(encoded, 'base64')
          } else {
            const remote = await validateImageOrigin(encoded, resolved.allowedImageOrigins)
            bytes = await readRemoteImage(remote, controller, resolved.maxBytes - totalBytes)
          }
          if (bytes.byteLength === 0) continue
          totalBytes += bytes.byteLength
          if (totalBytes > resolved.maxBytes) throw new Error(`generate_image: generated images exceed the ${resolved.maxBytes}-byte limit`)
          const format = imageFormat(bytes, typeof item.mime_type === 'string' ? item.mime_type : 'unknown')
          const filename = `img-${Date.now()}-${randomUUID().slice(0, 8)}.${format.extension}`
          const file = resolvePath(outputDir, filename)
          const downloadFile = resolvePath(downloadRoot, filename)
          if (file !== joinPath(outputDir, filename) || downloadFile !== joinPath(downloadRoot, filename)) throw new Error('generate_image: output path escaped its directory')
          await writeNewFile(file, bytes)
          createdFiles.push(file)
          try {
            await writeNewFile(downloadFile, bytes)
          } catch (error) {
            await (await import('node:fs/promises')).unlink(file).catch(() => {})
            throw error
          }
          createdFiles.push(downloadFile)
          paths.push(file)

          let imageRef
          try {
            const attachments = ctx.get('attachments')
            if (attachments !== undefined) imageRef = await attachments.saveImage({ data: new Uint8Array(bytes), mediaType: format.mimeType, name: filename })
          } catch (_error) { /* thumbnail is best-effort; the download remains available */ }
          if (imageRef !== undefined) {
            imageRefs.push({
              attachmentId: imageRef.attachmentId, mediaType: imageRef.mediaType, bytes: imageRef.bytes ?? bytes.byteLength,
              width: imageRef.width, height: imageRef.height, ...(imageRef.name === undefined ? {} : { name: imageRef.name }),
            })
          }
          downloads.push({
            name: filename,
            url: downloadAccess.urlFor(downloadFile, { root: downloadRoot, filename, mimeType: format.mimeType, bytes: bytes.byteLength }),
            ...(imageRef?.attachmentId === undefined ? {} : { attachmentId: imageRef.attachmentId }),
          })
        }
        if (paths.length === 0) throw new Error('generate_image: no usable image data in response')
        return { paths, downloads, imageRefs, message: `Generated ${paths.length} image(s):\n${paths.join('\n')}` }
      } catch (error) {
        const { unlink } = await import('node:fs/promises')
        await Promise.all(createdFiles.map(path => unlink(path).catch(() => {})))
        throw error
      } finally {
        clearTimeout(timer)
      }
    },
  }))
}
