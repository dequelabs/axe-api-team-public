import { parseAllDocuments } from 'yaml'

type Mapping = Record<string, unknown>

export interface LockfileDocuments {
  /** The env document, which pnpm writes first; empty when there is none. */
  env: Mapping
  /** The document with the project's own importers and packages. */
  main: Mapping
}

/** Splits pnpm-lock.yaml into its env document and its main document. */
export function lockfileDocuments(lockfile: string): LockfileDocuments {
  const documents = parseAllDocuments(lockfile).map(
    document => document.toJS() as Mapping
  )
  return {
    env: documents.length > 1 ? documents[0] : {},
    main: documents[documents.length - 1]
  }
}

/** The main document's text, from its first line to the end of the file. */
function mainText(lockfile: string): string {
  const documents = parseAllDocuments(lockfile)
  // Its range starts at the `---` that follows an env document.
  return lockfile
    .slice(documents[documents.length - 1].range[0])
    .replace(/^---\n/, '')
}

/** Whether `path` in the env document is one of pnpm's own entries. */
function isPnpmOwn(path: string[]): boolean {
  const name = path.join(' › ')
  return (
    name === 'lockfileVersion' ||
    name === 'importers › . › packageManagerDependencies › pnpm' ||
    /^(?:packages|snapshots) › (?:pnpm|@pnpm\/exe\.[^@]+)@[^@]+$/.test(name)
  )
}

const isMapping = (value: unknown): value is Mapping =>
  typeof value === 'object' && value !== null

/**
 * The path of the first difference between `before` and `after` that
 * `allowed` does not allow, or undefined. A missing mapping and an empty
 * one are the same.
 */
function difference(
  before: unknown,
  after: unknown,
  path: string[],
  allowed: (path: string[]) => boolean
): string[] | undefined {
  if (allowed(path)) {
    return undefined
  }
  if (isMapping(before) && isMapping(after)) {
    for (const key of new Set([
      ...Object.keys(before),
      ...Object.keys(after)
    ])) {
      const found = difference(
        before[key] ?? {},
        after[key] ?? {},
        [...path, key],
        allowed
      )
      if (found) {
        return found
      }
    }
    return undefined
  }
  return before === after ? undefined : path
}

/**
 * Checks that `after` differs from `before` only in pnpm's own entries of
 * the env document: `packageManagerDependencies.pnpm` and the `pnpm@*` and
 * `@pnpm/exe.*@*` package and snapshot entries. The main document must keep
 * every byte. Returns `after` when it does, and throws an error naming the
 * entry, or the main document when only its layout changed, when anything
 * else changed.
 */
export default function lockfileGuard(before: string, after: string): string {
  const old = lockfileDocuments(before)
  const updated = lockfileDocuments(after)
  const changes: [string, string | undefined][] = [
    [
      'env document',
      difference(old.env, updated.env, [], isPnpmOwn)?.join(' › ')
    ],
    [
      'main document',
      difference(old.main, updated.main, [], () => false)?.join(' › ') ??
        (mainText(before) === mainText(after) ? undefined : 'the layout')
    ]
  ]
  for (const [document, change] of changes) {
    if (change !== undefined) {
      throw new Error(
        `pnpm-lock.yaml changed outside pnpm's own entries: ${change} in its ${document}. ` +
          'No branch or pull request was written. Until a later pnpm version passes this check, bump pnpm by hand, or set `hold-major: true` to stay on the current major version.'
      )
    }
  }
  return after
}
