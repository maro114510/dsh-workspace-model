import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

// DSH evaluates engines.dsh with prereleases included, so the test must too.
const admits = (version: string) => semver.satisfies(version, manifest.engines.dsh, { includePrerelease: true })

test('the declared DSH range admits every release from 0.2.2-rc.1 on, including ones not published yet', () => {
  for (const version of ['0.2.2-rc.1', '0.2.2', '0.2.3-alpha.4', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-rc.1', '1.0.0-alpha.1', '2.0.0']) {
    assert.equal(admits(version), true, version)
  }
})

test('the declared DSH range refuses releases before 0.2.2-rc.1', () => {
  for (const version of ['0.1.7', '0.2.1', '0.2.2-alpha.3', '0.2.2-rc.0']) {
    assert.equal(admits(version), false, version)
  }
})
