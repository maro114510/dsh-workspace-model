import { execFileSync } from 'node:child_process'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const output = execFileSync(npm, ['pack', '--dry-run', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const [pack] = JSON.parse(output)
const actual = pack.files.map((file) => file.path).sort()
const expected = [
  'LICENSE',
  'README.md',
  'cordis.patch.yml',
  'icon.svg',
  'lib/client.js',
  'lib/index.js',
  'locale/en.json',
  'locale/ja.json',
  'package.json',
].sort()

if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  console.error('Packed files do not match the intended package contents.')
  console.error('expected: ' + expected.join(', '))
  console.error('actual:   ' + actual.join(', '))
  process.exit(1)
}
console.log('Packed files: ' + actual.join(', '))
