import fs from 'node:fs'

const { version, engines } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// The package version, read from package.json so the TUI header holds no second copy of it.
export const PACKAGE_VERSION = version

// package.json 의 engines.node 는 「>=22.13.0」 모양이다
export const REQUIRED_NODE_VERSION = engines.node.replace('>=', '')
