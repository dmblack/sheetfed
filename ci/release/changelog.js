// Keeps CHANGELOG.md: one section for each release, newest first, listing the commits since the release before it.
//
//   node ci/release/changelog.js next [--final]   The next version: today's date, such as 2026.12.5, or its next
//                                                 pre-release, such as 2026.12.5-rc.2, without --final.
//   node ci/release/changelog.js section <version> Prints the section that the release would add.
//   node ci/release/changelog.js add <version>     Adds that section to the top of CHANGELOG.md.
//   node ci/release/changelog.js extract <version> Prints the release's section from CHANGELOG.md.
//
// A pre-release lists the commits since the last tag before it. A release lists the commits since the last release
// before it that was not a pre-release, so it rolls up those of its pre-releases. The first release lists every
// commit. Merges and release commits are left out.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const FILE = 'CHANGELOG.md'
const TITLE = '# Changelog\n\nEach release lists the commits since the release before it. A pre-release, such as 2026.12.5-rc.1, lists those since the last tag, and a release those since the last release that was not a pre-release.\n'
const REPOSITORY = 'https://github.com/dmblack/sheetfed'
const VERSION = /^20\d{2}\.(?:1[0-2]|[1-9])\.(?:3[01]|[12]\d|[1-9])(?:-[a-z]+\.[1-9]\d*)?$/

const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()

// Orders versions: by date, then a pre-release before its release, then by the pre-release's number.
function compare(one, two) {
  const parts = (version) => {
    const [date, pre = null] = version.split(/-(.*)/s)
    return { date: date.split('.').map(Number), pre }
  }
  const [a, b] = [parts(one), parts(two)]
  for (let at = 0; at < 3; at += 1) if (a.date[at] !== b.date[at]) return a.date[at] - b.date[at]
  if (a.pre === b.pre) return 0
  if (a.pre === null) return 1
  if (b.pre === null) return -1
  const [nameA, numberA] = a.pre.split('.')
  const [nameB, numberB] = b.pre.split('.')
  return nameA === nameB ? Number(numberA) - Number(numberB) : nameA < nameB ? -1 : 1
}

const tags = () => git('tag', '--list', '20*').split('\n').filter((tag) => VERSION.test(tag)).sort(compare)

export function nextVersion({ final = false, today = new Date() } = {}) {
  const date = `${today.getFullYear()}.${today.getMonth() + 1}.${today.getDate()}`
  if (final) return date
  const taken = tags().filter((tag) => tag.startsWith(`${date}-rc.`)).map((tag) => Number(tag.split('.').at(-1)))
  return `${date}-rc.${Math.max(0, ...taken) + 1}`
}

// The tag that the release's commits are counted from, or null for the first release.
export function previousRelease(version) {
  const earlier = tags().filter((tag) => compare(tag, version) < 0 && (version.includes('-') || !tag.includes('-')))
  return earlier.at(-1) ?? null
}

export function makeSection(version, { today = new Date() } = {}) {
  if (!VERSION.test(version)) throw new Error(`The version must look like 2026.12.5 or 2026.12.5-rc.1, not: ${version}`)
  const previous = previousRelease(version)
  const log = git('log', '--no-merges', '--format=%h%x1f%s%x1f%b%x1e', previous ? `${previous}..HEAD` : 'HEAD')
  const commits = []
  const breaking = []
  for (const entry of log.split('\x1e').map((text) => text.trim()).filter(Boolean)) {
    const [hash, subject, body = ''] = entry.split('\x1f')
    if (/^chore: release \S+$/.test(subject)) continue
    const link = `[${hash}](${REPOSITORY}/commit/${hash})`
    commits.push(`- ${link} ${subject}`)
    const note = /^BREAKING CHANGE: ([^]+?)(?:\n\n|$(?![^]))/m.exec(body)?.[1].replace(/\s+/g, ' ')
    if (note || /^\w+(?:\([^)]*\))?!:/.test(subject)) breaking.push(`- ${link} ${note ?? subject}`)
  }
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
  const heading = `## ${version} (${date})`
  const since = previous ? `Changes since ${previous}.` : 'The first release.'
  // Nothing came before the first release, so it breaks nothing.
  return [heading, '', since, '',
    ...(previous && breaking.length ? ['Breaking changes:', '', ...breaking, ''] : []),
    ...(commits.length ? commits : ['- No changes.']), ''].join('\n')
}

export function addSection(version) {
  const text = existsSync(FILE) ? readFileSync(FILE, 'utf8') : TITLE
  if (extractSection(version, text) !== null) throw new Error(`${FILE} already has ${version}.`)
  const at = text.search(/^## /m)
  const section = `${makeSection(version)}\n`
  writeFileSync(FILE, at < 0 ? `${text.trimEnd()}\n\n${section}` : `${text.slice(0, at)}${section}${text.slice(at)}`)
}

// The release's section of CHANGELOG.md, without its heading, or null if it has none.
export function extractSection(version, text = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '') {
  const sections = text.split(/^(?=## )/m)
  const found = sections.find((section) => section.startsWith(`## ${version} `) || section.trimEnd() === `## ${version}`)
  return found === undefined ? null : found.replace(/^## [^\n]*\n/, '').trim()
}

// The newest release in CHANGELOG.md.
export function latestSection(text = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '') {
  return /^## (\S+)/m.exec(text)?.[1] ?? null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, argument] = process.argv.slice(2)
  try {
    if (command === 'next') console.log(nextVersion({ final: argument === '--final' }))
    else if (command === 'section') process.stdout.write(makeSection(argument))
    else if (command === 'add') addSection(argument)
    else if (command === 'extract') {
      const section = extractSection(argument)
      if (section === null) throw new Error(`${FILE} has no section for ${argument}.`)
      console.log(section)
    } else if (command === 'latest') console.log(latestSection() ?? '')
    else throw new Error('Usage: changelog.js next [--final] | section <version> | add <version> | extract <version> | latest')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
