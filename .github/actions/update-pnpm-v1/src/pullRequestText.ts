import semver from 'semver'

export interface PullRequestTextOptions {
  /** The prefix from commitPrefix, such as `chore:` or `feat(deps):`. */
  prefix: string
  /** The version the title says pnpm moves from: A, or C when packageManager is already at B. */
  from: string
  /** B: the version every pin moves to. */
  to: string
  /** Every pnpm version on the npm registry, prereleases included. */
  versions: readonly string[]
  /** The paths, from the repository root, of the files the pull request changes. */
  paths: readonly string[]
}

export interface PullRequestText {
  title: string
  /** The one commit's message, the same as the title. */
  commitMessage: string
  body: string
}

/** The release notes of a pnpm version on GitHub. */
const releaseNotes = (version: string) =>
  `https://github.com/pnpm/pnpm/releases/tag/v${version}`

/**
 * The pull request's title, its commit message and its body. The body says
 * when B is a new major, links the release notes of every stable version
 * above `from` up to and including B, and lists the changed files.
 */
export default function buildPullRequestText({
  prefix,
  from,
  to,
  versions,
  paths
}: PullRequestTextOptions): PullRequestText {
  const title = `${prefix} bump pnpm from ${from} to ${to}`
  const releases = semver.sort(
    versions.filter(
      version =>
        semver.prerelease(version) === null &&
        semver.gt(version, from) &&
        semver.lte(version, to)
    )
  )
  const [fromMajor, toMajor] = [semver.major(from), semver.major(to)]
  const body = [
    `Bumps [pnpm](https://github.com/pnpm/pnpm) from ${from} to ${to}.`,
    ...(toMajor > fromMajor
      ? [
          '',
          `**This is a major version bump, from pnpm ${fromMajor} to pnpm ${toMajor}.**`
        ]
      : []),
    '',
    '## Release notes',
    '',
    ...releases.map(version => `- [v${version}](${releaseNotes(version)})`),
    '',
    '## Changed files',
    '',
    ...paths.map(path => `- \`${path}\``),
    ''
  ].join('\n')
  return { title, commitMessage: title, body }
}
