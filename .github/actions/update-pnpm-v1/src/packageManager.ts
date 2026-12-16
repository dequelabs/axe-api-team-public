import semver from 'semver'
import type { Pin } from './types'

/** A JSON string, or a character that opens, closes or separates values. */
const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\]:,]/g

/** How each bracket changes the depth of nesting. */
const DEPTH: Readonly<Record<string, number>> = {
  '{': 1,
  '[': 1,
  '}': -1,
  ']': -1
}

/** The text of a root `packageManager` string and where it starts. */
interface RootValue {
  /** The string's source text, between its quotes. */
  text: string
  /** Where `text` starts in the package.json. */
  start: number
}

/**
 * The root object's `packageManager` string in a package.json, or null when
 * the root has none. A `packageManager` key in a nested object is not the
 * root's, and of duplicate root keys the last counts, as with JSON.parse,
 * which npm, Node.js, Corepack and pnpm read package.json with.
 */
function rootPackageManager(content: string): RootValue | null {
  let depth = 0
  let previous = ''
  let key = ''
  let value: RootValue | null = null
  for (const { 0: token, index } of content.matchAll(JSON_TOKEN)) {
    // A root string after a colon is a value; any other root string is a key.
    if (depth === 1 && token.startsWith('"')) {
      if (previous !== ':') {
        key = token
        // A later packageManager key replaces an earlier one's value.
        if (key === '"packageManager"') {
          value = null
        }
      } else if (key === '"packageManager"') {
        value = { text: token.slice(1, -1), start: index + 1 }
      }
    }
    depth += DEPTH[token] ?? 0
    previous = token
  }
  return value
}

/**
 * A pnpm `packageManager` value: the version, then an optional
 * `+sha512.<hex>` Corepack hash.
 */
const PNPM = /^pnpm@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(\+sha512\.[0-9a-f]+)?$/

/**
 * The root `packageManager` value when it pins pnpm, with its version and
 * Corepack hash, or null.
 */
function rootPnpm(content: string) {
  const root = rootPackageManager(content)
  const match = PNPM.exec(root?.text ?? '')
  return root && match ? { ...root, version: match[1], hash: match[2] } : null
}

/**
 * Finds the pnpm pin in a package.json's root `packageManager` field.
 * Returns null when the field is missing or names another package manager.
 */
export function findPackageManagerPin(
  path: string,
  content: string
): Pin | null {
  const pnpm = rootPnpm(content)
  if (!pnpm) {
    return null
  }
  const start = pnpm.start + 'pnpm@'.length
  return {
    path,
    kind: 'packageManager',
    version: pnpm.version,
    start,
    end: start + pnpm.version.length
  }
}

/**
 * Moves a package.json's root pnpm `packageManager` pin to `version`. A
 * `+sha512.<hash>` suffix stays, with the hex SHA-512 that `integrity`
 * (the registry's `sha512-<base64>` dist.integrity for pnpm@version) holds.
 * Every other byte is unchanged.
 */
export function rewritePackageManager(
  content: string,
  version: string,
  integrity: string
): string {
  const pnpm = rootPnpm(content)
  if (!pnpm) {
    return content
  }
  const suffix = pnpm.hash
    ? `+sha512.${Buffer.from(integrity.replace(/^sha512-/, ''), 'base64').toString('hex')}`
    : ''
  return (
    content.slice(0, pnpm.start) +
    `pnpm@${version}${suffix}` +
    content.slice(pnpm.start + pnpm.text.length)
  )
}

/**
 * A pnpm `packageManager` value with a Corepack hash other than
 * `+sha512.<hex>`, such as the `+sha256.<hex>` older Corepack wrote.
 */
const OTHER_HASH =
  /^pnpm@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\+(?!sha512\.[0-9a-f]+$)/

/**
 * The package.json's root pnpm `packageManager` value when its Corepack
 * hash is not `+sha512.<hex>`, or null. findPackageManagerPin reports no
 * pin for such a value, and the action does not move it.
 */
export function otherHashPackageManager(content: string): string | null {
  const root = rootPackageManager(content)
  return root && OTHER_HASH.test(root.text) ? root.text : null
}

/** The fields of a package.json that declare which pnpm versions it accepts. */
interface PnpmRanges {
  engines?: { pnpm?: string }
  devEngines?: {
    packageManager?: PackageManagerEngine | PackageManagerEngine[]
  }
}

interface PackageManagerEngine {
  name?: string
  version?: string
}

/**
 * The `engines.pnpm` or `devEngines.packageManager` declaration in a
 * package.json that pnpm `version` does not satisfy, as `<field> "<range>"`,
 * or null when there is none. pnpm refuses to install in such a project.
 */
export function unsatisfiedPnpmRange(
  content: string,
  version: string
): string | null {
  // npm, Node.js and pnpm read a package.json that starts with a byte-order mark.
  const { engines, devEngines } = JSON.parse(
    content.replace(/^\uFEFF/, '')
  ) as PnpmRanges
  const declared = [
    ['engines.pnpm', engines?.pnpm],
    ...[devEngines?.packageManager ?? []]
      .flat()
      .filter(engine => engine.name === 'pnpm')
      .map(engine => ['devEngines.packageManager', engine.version])
  ]
  const unsatisfied = declared.find(
    ([, range]) => range !== undefined && !semver.satisfies(version, range)
  )
  return unsatisfied ? `${unsatisfied[0]} "${unsatisfied[1]}"` : null
}
