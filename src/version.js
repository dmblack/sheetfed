import { readFileSync } from 'node:fs'

// The package's version. A release's package has the release's version, such as 2026.12.5-rc.1, and a package that
// ci/pack.sh makes from a commit has the commit, such as 0.0.0-g7ab5300c1234. A checkout of the source is
// "development".
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
export const VERSION = version === '0.0.0-development' ? 'development' : version
