import semver from 'semver'
import type { Pin } from './types'

/**
 * A pnpm `packageManager` value: the text before the version, the version,
 * and an optional `+sha512.<hex>` Corepack hash.
 */
const PACKAGE_MANAGER =
  /("packageManager"\s*:\s*"pnpm@)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(\+sha512\.[0-9a-f]+)?"/

/**
 * Finds the pnpm pin in a package.json's `packageManager` field. Returns
 * null when the field is missing or names another package manager.
 */
export function findPackageManagerPin(
  path: string,
  content: string
): Pin | null {
  const match = PACKAGE_MANAGER.exec(content)
  if (!match) {
    return null
  }
  const start = match.index + match[1].length
  const version = match[2]
  return {
    path,
    kind: 'packageManager',
    version,
    start,
    end: start + version.length
  }
}

/**
 * Moves a package.json's pnpm `packageManager` pin to `version`. A
 * `+sha512.<hash>` suffix stays, with the hex SHA-512 that `integrity`
 * (the registry's `sha512-<base64>` dist.integrity for pnpm@version) holds.
 * Every other byte is unchanged.
 */
export function rewritePackageManager(
  content: string,
  version: string,
  integrity: string
): string {
  const match = PACKAGE_MANAGER.exec(content)
  if (!match) {
    return content
  }
  const [value, before, , hash] = match
  const suffix = hash
    ? `+sha512.${Buffer.from(integrity.replace(/^sha512-/, ''), 'base64').toString('hex')}`
    : ''
  return (
    content.slice(0, match.index) +
    `${before}${version}${suffix}"` +
    content.slice(match.index + value.length)
  )
}

/**
 * A pnpm `packageManager` value with a Corepack hash other than
 * `+sha512.<hex>`, such as the `+sha256.<hex>` older Corepack wrote.
 */
const OTHER_HASH =
  /"packageManager"\s*:\s*"(pnpm@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\+(?!sha512\.[0-9a-f]+")[^"]*)"/

/**
 * The package.json's pnpm `packageManager` value when its Corepack hash is
 * not `+sha512.<hex>`, or null. findPackageManagerPin reports no pin for
 * such a value, and the action does not move it.
 */
export function otherHashPackageManager(content: string): string | null {
  return OTHER_HASH.exec(content)?.[1] ?? null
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
