import semver from 'semver'
import type { PnpmRelease } from './registry'

/** The release age a version needs unless overridden: 7×24 hours. */
const MINIMUM_RELEASE_AGE = 7 * 24 * 60 * 60 * 1000

export interface ChooseVersionOptions {
  /** The pnpm versions on the npm registry, with their publish times. */
  releases: readonly Pick<PnpmRelease, 'version' | 'published'>[]
  /** A: the repository's current pnpm version. */
  current: string
  /** The clock that release ages are measured against. */
  now: Date
  /** The `ignore-release-age` input: drop the 7-day rule. */
  ignoreReleaseAge: boolean
  /** The `hold-major` input: keep to A's major line. */
  holdMajor: boolean
}

/**
 * Chooses B: the highest stable version published at least 7 days before
 * `now`, unless `ignoreReleaseAge` is set, and in A's major line when
 * `holdMajor` is set. Returns null when no release qualifies.
 */
export default function chooseVersion({
  releases,
  current,
  now,
  ignoreReleaseAge,
  holdMajor
}: ChooseVersionOptions): string | null {
  const candidates = releases
    .filter(
      ({ version, published }) =>
        semver.prerelease(version) === null &&
        (ignoreReleaseAge ||
          now.getTime() - published.getTime() >= MINIMUM_RELEASE_AGE) &&
        (!holdMajor || semver.major(version) === semver.major(current))
    )
    .map(release => release.version)
  return semver.rsort(candidates)[0] ?? null
}
