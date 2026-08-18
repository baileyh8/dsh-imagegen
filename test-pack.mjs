import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const exec = promisify(execFile)
const root = await mkdtemp(join(tmpdir(), 'dsh-imagegen-pack-'))
try {
  await exec('npm', ['run', 'build:client'], { cwd: new URL('.', import.meta.url), encoding: 'utf8', env: { ...process.env, ESBUILD_BINARY_PATH: process.env.ESBUILD_BINARY_PATH || undefined } })
  const { stdout } = await exec('npm', ['pack', '--json', '--ignore-scripts'], { cwd: new URL('.', import.meta.url), encoding: 'utf8' })
  const packed = JSON.parse(stdout)
  const filename = packed[0]?.filename
  assert.equal(typeof filename, 'string')
  const tarball = join(new URL('.', import.meta.url).pathname, filename)
  const listing = await exec('tar', ['-tzf', tarball], { encoding: 'utf8' })
  for (const expected of ['package/host.js', 'package/lib/index.js', 'package/lib/download.js', 'package/lib/client.js', 'package/package.json']) {
    assert.match(listing.stdout, new RegExp(`^${expected.replaceAll('/', '\\/')}$`, 'm'))
  }
  await rm(tarball, { force: true })
  console.log('dsh-imagegen npm pack smoke passed')
} finally {
  await rm(root, { recursive: true, force: true })
}
