/**
 * The full document for the `pnpm` package. The abbreviated one npm serves
 * to installers has no `time` map.
 */
const PACKUMENT_URL = 'https://registry.npmjs.org/pnpm'

/** The parts of the `pnpm` packument this action reads. */
interface Packument {
  versions: Record<string, { dist: { integrity: string } }>
  /** Publish times by version, beside `created` and `modified`. */
  time: Record<string, string>
}

/** A published version of the `pnpm` package on the npm registry. */
export interface PnpmRelease {
  version: string
  /** When the npm registry published this version. */
  published: Date
  /** The version's `dist.integrity`: `sha512-<base64>` of its tarball. */
  integrity: string
}

/** Throws `error` again as an error naming the URL and the reason. */
function failed(error: Error): never {
  // Node's fetch rejects with "fetch failed", and a body read with
  // "terminated", and keeps the reason in `cause`. When every address of the
  // host fails, the cause is an AggregateError with an empty message, and the
  // reasons are its `errors`.
  const cause = error.cause as
    { message?: string; errors?: Error[]; code?: string } | undefined
  const reason =
    cause?.message ||
    cause?.errors?.map(inner => inner.message).join('; ') ||
    cause?.code
  throw new Error(
    `GET ${PACKUMENT_URL} failed: ${error.message}${reason ? ` (${reason})` : ''}`,
    { cause: error }
  )
}

/**
 * Reads every published pnpm version, with its publish time and
 * `dist.integrity`, from one GET of https://registry.npmjs.org/pnpm.
 */
export default async function getPnpmReleases(
  fetch: typeof globalThis.fetch
): Promise<PnpmRelease[]> {
  const response = await fetch(PACKUMENT_URL).catch(failed)
  if (!response.ok) {
    throw new Error(
      `GET ${PACKUMENT_URL} failed with status ${response.status}`
    )
  }
  const { versions, time } = (await response.json().catch(failed)) as Packument
  // Only `versions` keys: `time` also holds created, modified and the
  // times of unpublished versions.
  return Object.entries(versions).map(([version, { dist }]) => ({
    version,
    published: new Date(time[version]),
    integrity: dist.integrity
  }))
}
