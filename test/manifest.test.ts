import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')

// DSH evaluates engines.dsh with prereleases included, so the test must too.
const admits = (version: string) => semver.satisfies(version, manifest.engines.dsh, { includePrerelease: true })

test('the declared DSH range admits the verified releases', () => {
  for (const version of ['0.2.2-rc.1', '0.2.2-rc.2', '0.2.2', '0.3.0-rc.2', '0.3.0-rc.4']) {
    assert.equal(admits(version), true, version)
  }
})

test('the declared DSH range refuses unverified releases', () => {
  const unverified = ['0.2.2-rc.0', '0.2.3-alpha.2', '0.2.3-alpha.4', '0.2.3', '0.3.0-rc.1', '0.3.0-rc.3', '0.3.0-rc.5', '0.3.0']
  for (const version of unverified) {
    assert.equal(admits(version), false, version)
  }
})

test('the README lists the verified DSH versions', () => {
  const section = readme.split(/^## /m).find((part) => part.startsWith('Supported DSH versions'))
  assert.ok(section, 'Supported DSH versions section')
  assert.match(section, /0\.2\.2-rc\.1/)
  assert.match(section, /0\.3\.0-rc\.2/)
  assert.match(section, /0\.3\.0-rc\.4/)
})
