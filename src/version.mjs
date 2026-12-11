import fs from 'node:fs'

// The package version, read from package.json so the TUI header holds no second copy of it.
export const PACKAGE_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
