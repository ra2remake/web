import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { root as base, siblings } from './siblings.mjs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const workspace = resolve(base, '../scripts/start.mjs')
if (existsSync(resolve(base, '../repositories.json')) && existsSync(workspace)) {
  await import(pathToFileURL(workspace).href)
} else {
  const require = createRequire(import.meta.url)
  const pkg = JSON.parse(readFileSync(resolve(base, 'package.json'), 'utf8'))
  const needBuild = existsSync(resolve(base, 'tsconfig.json'))
  const local = siblings()
  // npm links the same sibling packages that the web host discovers by name.
  const deps = { ...pkg.dependencies, ...(needBuild ? pkg.devDependencies : {}) }
  const missing = Object.keys(deps).some((name) => {
    if (!needBuild && local.has(name)) return false
    return !require.resolve.paths(name)?.some((dir) => existsSync(resolve(dir, name, 'package.json')))
  })
  const run = (args) => {
    const options = { cwd: base, stdio: 'inherit', windowsHide: true }
    const entry =
      process.env.npm_execpath ?? resolve(process.execPath, '../node_modules/npm/bin/npm-cli.js')
    if (existsSync(entry)) execFileSync(process.execPath, [entry, ...args], options)
    else if (process.platform === 'win32') {
      const path = execFileSync('where.exe', ['npm.cmd'], { encoding: 'utf8', windowsHide: true }).split(
        /\r?\n/,
      )[0]
      execFileSync(
        process.execPath,
        [resolve(path, '../node_modules/npm/bin/npm-cli.js'), ...args],
        options,
      )
    } else execFileSync('npm', args, options)
  }
  if (missing)
    run([
      'install',
      '--no-save',
      '--prefer-offline',
      '--no-audit',
      '--no-fund',
      ...(needBuild ? ['--include=dev'] : []),
      ...Object.keys(pkg.dependencies)
        .filter((name) => local.has(name))
        .map((name) => 'file:' + local.get(name)),
    ])
  // Resolve the dependencies of linked declaration files through this install.
  if (needBuild) run(['run', 'build', '--', '--preserveSymlinks'])
  await import('./serve.mjs')
}
