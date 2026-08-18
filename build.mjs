import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const source = resolve(root, 'index.tsx')
const output = resolve(root, 'client.js')
const map = `${output}.map`

const esbuild = await import(process.env.ESBUILD_PACKAGE || 'esbuild')
await mkdir(root, { recursive: true })
await esbuild.build({
  entryPoints: [source],
  outfile: output,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  sourcemap: true,
  external: [
    '@deepseek-ai/*',
    '@deepseek-ai/cordis',
    'react',
    'react-dom',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
    'scheduler',
  ],
  banner: {
    js: "window.__ModuleLoader__.load({ id: '@dsh-external/dsh-imagegen', factory: (require) => { var module = { exports: {} }; var exports = module.exports;",
  },
  footer: {
    js: 'return module.exports; } });',
  },
})

const content = await readFile(output, 'utf8')
if (!content.includes("window.__ModuleLoader__.load({ id: '@dsh-external/dsh-imagegen'")) {
  throw new Error('dsh-imagegen client bundle is missing the ModuleLoader handoff')
}
console.log(`built ${output}`)
console.log(`built ${map}`)
