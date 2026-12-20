import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const base = resolve(root, '..')
// This is also used before npm and the engine's full registry are available.
export function siblings() {
  const found = new Map()
  for (const parent of [base, resolve(base, 'mods')]) {
    if (!existsSync(parent)) continue
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const dir = resolve(parent, entry.name)
      try {
        const { name } = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
        if (typeof name === 'string' && name.startsWith('@ra2remake/') && !found.has(name))
          found.set(name, dir)
      } catch {
        /* Other checkouts need not be npm packages. */
      }
    }
  }
  return found
}
