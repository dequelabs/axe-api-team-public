import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import semver from 'semver'
import commitPrefix from './commitPrefix.ts'
import buildPullRequestText, {
  type PullRequestTextOptions
} from './pullRequestText.ts'

/** B, the version every pin moves to. */
const B = '12.27.0'

/** GitHub's limit on the length of a pull request body. */
const GITHUB_BODY_LIMIT = 65_536

/** The release notes of a pnpm version on GitHub. */
const releaseNotes = (version: string) =>
  `https://github.com/pnpm/pnpm/releases/tag/v${version}`

/** The pnpm release-notes links in `body`, each once, in the order they first appear. */
function releaseLinks(body: string): string[] {
  const links = body.match(
    /https:\/\/github\.com\/pnpm\/pnpm\/releases\/tag\/v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]*[0-9A-Za-z])?/g
  )
  return [...new Set(links)]
}

/**
 * The sentence in `body` that says this is a major bump from the `from`
 * major to the `to` major: it says "major" and names both majors.
 */
function majorBumpSentence(body: string, from: number, to: number) {
  return body
    .split(/\n|(?<=[.!?])\s+/)
    .find(
      sentence =>
        /\bmajor\b/i.test(sentence) &&
        new RegExp(`\\b${from}\\b`).test(sentence) &&
        new RegExp(`\\b${to}\\b`).test(sentence)
    )
}

/**
 * pnpm versions around 12.25.0 → 12.27.0, out of order. Prereleases sit
 * between them, 12.26.0-rc.0 among them, and 12.9.0 sorts above 12.25.0
 * only as a string.
 */
const VERSIONS = [
  '12.28.0',
  '12.9.0',
  '12.26.0',
  '12.25.0',
  '13.0.0-alpha.0',
  '12.26.0-rc.0',
  '12.25.1',
  '12.24.0',
  '12.27.0-rc.1',
  '11.29.1',
  '12.27.0',
  '12.25.1-rc.0'
]

/** The files a pull request changes, one of each kind of pin file. */
const PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'services/billing/api.Dockerfile',
  '.github/workflows/format.yml',
  'tools/setup/action.yml'
]

/** buildPullRequestText for 12.25.0 → B, unless the options say otherwise. */
const build = (options: Partial<PullRequestTextOptions> = {}) =>
  buildPullRequestText({
    prefix: 'chore:',
    from: '12.25.0',
    to: B,
    versions: VERSIONS,
    paths: PATHS,
    ...options
  })

/** A .github/dependabot.yml whose root npm entry sets `prefix: 'feat(deps):'`. */
const DEPENDABOT_FEAT_DEPS = `version: 2

updates:
  - package-ecosystem: 'github-actions'
    directory: '/'
    schedule:
      interval: 'weekly'
    commit-message:
      prefix: 'ci'

  - package-ecosystem: 'npm'
    directory: '/'
    schedule:
      interval: 'weekly'
    commit-message:
      prefix: 'feat(deps):'
`

/** A .github/dependabot.yml whose root npm entry sets no prefix. */
const DEPENDABOT_NO_PREFIX = `version: 2

updates:
  - package-ecosystem: 'github-actions'
    directory: '/'
    schedule:
      interval: 'weekly'
    commit-message:
      prefix: 'ci'

  - package-ecosystem: 'npm'
    directory: '/'
    schedule:
      interval: 'weekly'
`

/**
 * Every pnpm version on https://registry.npmjs.org/pnpm from 10.0.0-alpha.0
 * on, with the 9.15.x backports published after 10.0.0, in the order npm
 * published them (read 2026-12-14).
 */
const REGISTRY_VERSIONS_SINCE_10 = `
10.0.0-alpha.0 10.0.0-alpha.1 10.0.0-alpha.2 10.0.0-alpha.3 10.0.0-alpha.4
10.0.0-beta.0 10.0.0-beta.1 10.0.0-beta.2 10.0.0-beta.3 10.0.0-rc.0
10.0.0-rc.1 10.0.0-rc.2 10.0.0-rc.3 10.0.0 9.15.4 10.1.0 9.15.5 10.2.0
10.2.1 10.3.0 10.4.0 10.4.1 9.15.6 10.5.0 10.5.1 10.5.2 9.15.7 10.6.0 10.6.1
9.15.8 10.6.2 9.15.9 10.6.3 10.6.4 10.6.5 10.7.0 10.7.1 10.8.0 10.8.1 10.9.0
10.10.0 10.11.0 10.11.1 10.12.0 10.12.1 10.12.2 10.12.3 10.12.4 10.13.0
10.13.1 10.14.0-0 10.14.0 10.15.0 10.15.1 10.16.0 10.16.1 10.17.0 10.17.1
10.18.0 10.18.1 10.18.2 10.18.3 10.19.0 10.19.1-oidc-test.0
10.19.1-oidc-test.2 10.19.1-oidc-test.3 10.20.0 10.21.0 10.22.0
11.0.0-alpha.0 11.0.0-alpha.1 11.0.0-dev.1001 11.0.0-dev.1002
11.0.0-dev.1003 11.0.0-dev.1005 10.23.0 10.24.0 10.25.0 10.26.0
11.0.0-alpha.2 10.26.1 10.26.2 10.27.0 10.28.0 11.0.0-alpha.3 10.28.1
10.28.2 10.29.1 10.29.2 10.29.3 11.0.0-alpha.4 11.0.0-alpha.5 10.30.0
10.30.1 11.0.0-alpha.6 11.0.0-alpha.7 11.0.0-alpha.8 11.0.0-alpha.9
11.0.0-alpha.10 10.30.2 11.0.0-alpha.11 10.30.3 11.0.0-alpha.12
11.0.0-alpha.13 10.31.0 10.32.0 11.0.0-alpha.14 10.32.1 11.0.0-alpha.15
11.0.0-alpha.16 11.0.0-beta.0 11.0.0-beta.1 11.0.0-beta.2 10.33.0
11.0.0-beta.3 11.0.0-beta.4 11.0.0-beta.4-0 11.0.0-beta.4-1 11.0.0-beta.5
11.0.0-beta.6 11.0.0-beta.7 11.0.0-beta.8 11.0.0-rc.0 11.0.0-rc.1
11.0.0-rc.2 11.0.0-rc.3 11.0.0-rc.4 11.0.0-rc.5 10.33.1 10.33.2 11.0.0
11.0.1 11.0.2 11.0.3 11.0.4 11.0.5 10.33.3 11.0.6 10.33.4 11.0.7 11.0.8
11.0.9 11.1.0 11.1.1 11.1.2 11.1.3 11.2.0 11.2.1 11.2.2 11.3.0 11.4.0
10.34.0 10.34.1 11.5.0 11.5.1 11.5.2 11.5.3 10.34.2 10.34.3 11.6.0 11.7.0
11.8.0 10.34.4 11.9.0 11.10.0 12.0.0-alpha.0 12.0.0-alpha.1 12.0.0-alpha.2
12.0.0-alpha.3 12.0.0-alpha.4 11.11.0 12.0.0-alpha.5 10.34.5 12.0.0-alpha.6
12.0.0-alpha.7 12.0.0-alpha.8 11.12.0 12.0.0-alpha.9 11.13.0 12.0.0-alpha.10
12.0.0-alpha.11 12.0.0-alpha.12 12.0.0-alpha.13 11.13.1 11.14.0
12.0.0-alpha.14 11.15.0 12.0.0-alpha.15 11.15.1 12.0.0-alpha.16
12.0.0-alpha.17 11.16.0 12.0.0-alpha.18 12.0.0-alpha.19 11.17.0
12.0.0-alpha.20 12.0.0-alpha.21 11.18.0 12.0.0-beta.0 12.0.0-beta.1
12.0.0-beta.2 11.19.0 12.0.0-beta.3 12.0.0-beta.4 11.20.0 12.0.0-rc.0
12.0.0-rc.1 11.21.0 12.0.0-rc.2 12.0.0-rc.3 12.0.0-rc.4 12.0.0-rc.5 11.22.0
12.0.0-rc.6 12.0.0-rc.7 12.0.0-rc.8 11.23.0 12.0.0-rc.9 11.24.0 12.0.0-rc.10
12.0.0-rc.11 12.0.0 11.25.0 12.1.0 12.2.0 12.2.1 12.3.0 12.3.1 12.3.2 12.3.3
12.3.4 11.26.0 12.4.0 12.4.1 11.27.0 12.4.2 12.5.0 12.5.1 11.27.1 12.6.0
11.28.0 12.7.0 11.28.1 12.8.0 11.28.2 12.8.1 10.34.6 12.8.2 11.28.3 12.9.0
11.28.4 12.9.1 11.28.5 12.10.0 12.10.1 12.11.0 12.11.1 12.11.2 12.12.0
12.12.1 10.34.7 12.13.0 11.28.6 12.14.0 11.28.7 12.15.0 11.28.8 10.34.8
10.34.9 12.16.0 11.28.9 12.16.1 12.17.0 11.28.10 11.28.11 12.18.0 12.19.0
12.20.0 11.28.12 12.21.0 11.28.13 12.22.0 12.23.0 11.29.0 12.24.0 12.25.0
12.25.1 12.26.0 12.27.0 12.28.0 12.29.0 10.34.10 11.29.1 13.0.0-alpha.0
`
  .split(/\s+/)
  .filter(Boolean)

describe('buildPullRequestText', () => {
  for (const [config, expected] of [
    [DEPENDABOT_FEAT_DEPS, 'feat(deps): bump pnpm from 12.8.1 to 12.27.0'],
    [DEPENDABOT_NO_PREFIX, 'chore: bump pnpm from 12.8.1 to 12.27.0']
  ]) {
    it(`titles the pull request and its commit \`${expected}\` for that Dependabot config`, () => {
      const files = new Map([
        ['package.json', '{\n  "packageManager": "pnpm@12.8.1"\n}\n'],
        ['.github/dependabot.yml', config]
      ])

      const { title, commitMessage } = build({
        prefix: commitPrefix(files),
        from: '12.8.1',
        to: B,
        paths: ['package.json', 'pnpm-lock.yaml']
      })

      assert.equal(title, expected)
      assert.equal(commitMessage, expected)
    })
  }

  it('links the release notes of every stable version above 12.25.0 up to 12.27.0, in ascending order, and of no prerelease', () => {
    assert.ok(
      semver.gt('12.26.0-rc.0', '12.25.0') && semver.lt('12.26.0-rc.0', B),
      '12.26.0-rc.0 lies between A and B'
    )

    const { body } = build()

    assert.deepEqual(releaseLinks(body), [
      releaseNotes('12.25.1'),
      releaseNotes('12.26.0'),
      releaseNotes('12.27.0')
    ])
  })

  it('lists every file the pull request changes', () => {
    const { body } = build()

    for (const path of PATHS) {
      assert.ok(body.includes(path), `the body lists ${path}:\n${body}`)
    }
  })

  for (const [from, to] of [
    ['11.5.1', '12.27.0'],
    ['10.34.10', '12.27.0']
  ]) {
    const [fromMajor, toMajor] = [semver.major(from), semver.major(to)]
    it(`says plainly that ${from} → ${to} is a major bump from ${fromMajor} to ${toMajor}`, () => {
      const { body } = build({ from, to })

      assert.ok(
        majorBumpSentence(body, fromMajor, toMajor),
        `a sentence says this is a major bump from ${fromMajor} to ${toMajor}:\n${body}`
      )
    })
  }

  for (const [from, to] of [
    ['12.25.0', '12.27.0'],
    ['12.8.1', '12.27.0'],
    ['11.5.1', '11.29.1']
  ]) {
    it(`says nothing of a major bump for ${from} → ${to}`, () => {
      const { body } = build({ from, to })

      assert.ok(
        releaseLinks(body).includes(releaseNotes(to)),
        `the body links ${to}:\n${body}`
      )
      assert.doesNotMatch(body, /\bmajor\b/i)
    })
  }

  it("links all 192 stable versions above 10.0.0 up to 12.29.0 from npm's real version list, and stays within GitHub's 65,536-character body limit", () => {
    const expected = REGISTRY_VERSIONS_SINCE_10.filter(
      version =>
        semver.prerelease(version) === null &&
        semver.gt(version, '10.0.0') &&
        semver.lte(version, '12.29.0')
    ).sort(semver.compare)
    assert.equal(expected.length, 192)

    const { body } = build({
      from: '10.0.0',
      to: '12.29.0',
      versions: REGISTRY_VERSIONS_SINCE_10
    })

    assert.deepEqual(releaseLinks(body), expected.map(releaseNotes))
    assert.ok(
      majorBumpSentence(body, 10, 12),
      `a sentence says this is a major bump from 10 to 12:\n${body}`
    )
    assert.ok(
      body.length <= GITHUB_BODY_LIMIT,
      `the body has ${body.length} characters`
    )
  })
})
