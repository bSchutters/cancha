// PostToolUse hook: after an edit inside mobile/, run its type check, lint and tests.
// Exit code 2 sends the failure back to Claude so it fixes it before going on.
import { execSync } from 'node:child_process'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
let input = ''
for await (const chunk of process.stdin) input += chunk
const file = (() => {
  try {
    const e = JSON.parse(input)
    return e.tool_input?.file_path ?? e.tool_input?.notebook_path ?? ''
  } catch {
    return ''
  }
})()
// Windows paths differ in drive-letter case ("c:\\" vs "C:\\"): compare them lowercased there.
const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
const abs = file ? norm(resolve(file)) : ''
if (!abs.startsWith(norm(root) + sep) || abs.includes(`${sep}node_modules${sep}`)) process.exit(0)

try {
  execSync('npm run --silent check', { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 })
} catch (e) {
  process.stderr.write(`mobile/ checks failed after editing ${file}:\n${e.stdout ?? ''}${e.stderr ?? ''}`.slice(0, 8000))
  process.exit(2)
}
