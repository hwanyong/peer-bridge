#!/usr/bin/env node
// Measures unpacked app bundles or package folders without running them.
// Usage: node docs/promo/measure/app-size.mjs <dir> [<dir> ...]
// Prints: sum of regular file sizes (symlinks not followed), file count,
// CFBundleShortVersionString and Electron version when the folder is a macOS .app,
// and every file larger than 20,000,000 bytes.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const BIG = 20_000_000

const walk = (dir) => {
  const result = { bytes: 0, files: 0, big: [] }
  const pending = [dir]
  while (pending.length > 0) {
    const current = pending.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        pending.push(full)
        continue
      }
      if (!entry.isFile()) continue
      const size = fs.lstatSync(full).size
      result.bytes += size
      result.files += 1
      if (size > BIG) result.big.push({ size, file: path.relative(dir, full) })
    }
  }
  return result
}

const plistValue = (file, key) => {
  if (!fs.existsSync(file)) return null
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, file], { encoding: 'utf8' }).trim()
}

for (const dir of process.argv.slice(2)) {
  const { bytes, files, big } = walk(dir)
  const version = plistValue(path.join(dir, 'Contents/Info.plist'), 'CFBundleShortVersionString')
  const electron = plistValue(
    path.join(dir, 'Contents/Frameworks/Electron Framework.framework/Resources/Info.plist'),
    'CFBundleVersion',
  )
  process.stdout.write(`== ${path.basename(dir)}\n`)
  if (version != null) process.stdout.write(`version ${version} electron ${electron}\n`)
  process.stdout.write(`${bytes} bytes, ${files} files\n`)
  for (const { size, file } of big.sort((a, b) => b.size - a.size)) {
    process.stdout.write(`  ${String(size).padStart(11)} ${file}\n`)
  }
}
