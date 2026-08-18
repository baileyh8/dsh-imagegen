import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const source = await readFile(new URL('./lib/index.js', import.meta.url), 'utf8')
const clientSource = await readFile(new URL('./index.tsx', import.meta.url), 'utf8')
const packageJson = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))
assert.equal(packageJson.private, undefined)
assert.equal(packageJson.main, './host.js')
assert.match(packageJson.peerDependencies['@deepseek-ai/dsh-tools'], />=/u)
assert.match(packageJson.dependencies['@deepseek-ai/schemastery'], />=/u)
assert.match(source, /imageRefs:\s*\{\s*type:\s*'array'/u)
assert.match(source, /downloads:\s*\{/u)
assert.match(source, /presentationMeta:/u)
assert.match(source, /downloadAccess\.urlFor/u)
assert.match(source, /prepareImagegenDownloadRoot/u)
assert.match(source, /downloadAccess\.urlFor\(downloadFile/u)
assert.match(source, /paths\.join\('\\n'\)/u)
assert.match(source, /imageFormat\(bytes/u)
assert.match(source, /Math\.min\(input\.n, resolved\.maxImages\)/u)
assert.match(source, /items\.length > resolved\.maxImages/u)
assert.match(source, /@deepseek-ai\/schemastery/u)
assert.match(source, /redirect: 'error'/u)
assert.match(source, /allowedImageOrigins/u)
assert.match(source, /isPrivateAddress/u)
assert.match(source, /saveImage/u)
assert.match(source, /createdFiles/u)
assert.match(source, /unsupported or invalid image media type/u)
assert.doesNotMatch(source, /2f8407d3-a174-4596-8844-0c8843d5a325|ac2a619e-cf02-406d-a5d5-52809b8edb7e/u)
assert.match(clientSource, /tool\.call\.toolview/u)
assert.match(clientSource, /key: TOOL_NAME/u)
assert.match(clientSource, /loadImage/u)
assert.match(clientSource, /resolveImage/u)
assert.match(clientSource, /ImageGallery/u)
assert.match(clientSource, /<a [^>]*href=\{grant\.url\}/u)
assert.match(clientSource, /attachmentId\?: string/u)
assert.match(clientSource, /images\.length === 0 && downloads\.length === 0/u)
assert.doesNotMatch(clientSource, /conversation\.chat\.node/u)
assert.doesNotMatch(source, /dshVisionToolkit|artifact-access|dsh-vision-toolkit\/artifacts/u)

const plugin = await import(new URL('./lib/index.js', import.meta.url))
const registered = []
const ctx = {
  tools: { register(tool) { registered.push(tool) } },
  get() { return undefined },
  inject() { return undefined },
}
await plugin.apply(ctx, {
  baseURL: 'http://127.0.0.1:10100/v1',
  apiKey: '',
  model: 'gpt-image-2',
  size: '1024x1024',
  outputDir: '/tmp/dsh-imagegen-test',
  timeoutMs: 1000,
  maxBytes: 1000,
  maxImages: 4,
  allowedImageOrigins: [],
})
assert.equal(registered.length, 1)
const tool = registered[0]
const ref = {
  attachmentId: 'att-test',
  mediaType: 'image/png',
  bytes: 4,
  width: 2,
  height: 2,
  name: 'test.png',
}
const result = tool.output.render({}, {
  paths: ['/tmp/test.png'],
  downloads: [{ attachmentId: ref.attachmentId, name: 'test.png', url: 'http://127.0.0.1:3080/_dsh/imagegen/download/test?download=1' }],
  imageRefs: [ref],
  message: 'Generated 1 image(s)',
})
assert.deepEqual(tool.output.presentationMeta({}, {
  paths: ['/tmp/test.png'],
  downloads: [{ name: 'test.png', url: 'http://127.0.0.1/download' }],
  imageRefs: [],
  message: 'safe',
}), {
  $dshImagegen: { downloads: [{ name: 'test.png', url: 'http://127.0.0.1/download' }] },
})
assert.deepEqual(result, [
  { type: 'image', attachment: ref },
  { type: 'text', text: 'Generated 1 image(s)' },
])
assert.deepEqual(tool.output.render({}, {
  paths: [],
  downloads: [],
  imageRefs: [{ attachmentId: 'missing-metadata' }],
  message: 'safe',
}), [
  { type: 'image', attachment: { attachmentId: 'missing-metadata' } },
  { type: 'text', text: 'safe' },
])
console.log('dsh-imagegen output schema/render checks passed')
