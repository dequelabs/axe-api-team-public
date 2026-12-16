import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import commitPrefix from './commitPrefix.ts'

/** One `updates` entry of a Dependabot config. */
interface Update {
  ecosystem: string
  directory?: string
  directories?: string[]
  commitMessage?: Record<string, string>
}

/** An `updates` entry as YAML lines, laid out like this repository's own. */
function updateLines({
  ecosystem,
  directory,
  directories,
  commitMessage
}: Update): string[] {
  return [
    `  - package-ecosystem: '${ecosystem}'`,
    ...(directory === undefined ? [] : [`    directory: '${directory}'`]),
    ...(directories === undefined
      ? []
      : ['    directories:', ...directories.map(dir => `      - '${dir}'`)]),
    '    schedule:',
    "      interval: 'weekly'",
    ...(commitMessage === undefined
      ? []
      : [
          '    commit-message:',
          ...Object.entries(commitMessage).map(
            ([key, value]) => `      ${key}: '${value}'`
          )
        ])
  ]
}

/** A Dependabot config with these `updates` entries, in order. */
function dependabotConfig(...updates: Update[]): string {
  return [
    'version: 2',
    '',
    'updates:',
    ...updates.flatMap(updateLines),
    ''
  ].join('\n')
}

/** The repository's files: a root package.json beside `files`. */
function repository(files: Record<string, string>): Map<string, string> {
  return new Map(
    Object.entries({
      'package.json': '{\n  "packageManager": "pnpm@12.8.1"\n}\n',
      ...files
    })
  )
}

/** A repository whose `.github/dependabot.yml` has these `updates` entries. */
const withDependabotYml = (...updates: Update[]) =>
  repository({ '.github/dependabot.yml': dependabotConfig(...updates) })

/** The root npm entry, with `prefix` as its `commit-message.prefix`. */
const rootNpm = (prefix: string): Update => ({
  ecosystem: 'npm',
  directory: '/',
  commitMessage: { prefix }
})

/** Entries whose prefixes must never be used: not npm, or not the root. */
const GITHUB_ACTIONS_AT_ROOT: Update = {
  ecosystem: 'github-actions',
  directory: '/',
  commitMessage: { prefix: 'ci' }
}
const DOCKER_AT_ROOT: Update = {
  ecosystem: 'docker',
  directory: '/',
  commitMessage: { prefix: 'docker' }
}
const NPM_IN_A_PACKAGE: Update = {
  ecosystem: 'npm',
  directory: '/packages/app',
  commitMessage: { prefix: 'app' }
}
const NPM_IN_PACKAGES: Update = {
  ecosystem: 'npm',
  directories: ['/packages/*'],
  commitMessage: { prefix: 'packages' }
}

describe('commitPrefix', () => {
  it("returns the root npm entry's prefix from .github/dependabot.yml, ignoring non-root and non-npm entries", () => {
    assert.equal(
      commitPrefix(
        withDependabotYml(
          GITHUB_ACTIONS_AT_ROOT,
          NPM_IN_A_PACKAGE,
          NPM_IN_PACKAGES,
          rootNpm('feat(deps):'),
          DOCKER_AT_ROOT
        )
      ),
      'feat(deps):'
    )
  })

  it("returns the root npm entry's prefix from .github/dependabot.yaml", () => {
    assert.equal(
      commitPrefix(
        repository({
          '.github/dependabot.yaml': dependabotConfig(
            GITHUB_ACTIONS_AT_ROOT,
            NPM_IN_A_PACKAGE,
            rootNpm('feat(deps):')
          )
        })
      ),
      'feat(deps):'
    )
  })

  it("returns the prefix of the npm entry whose directories list holds '/'", () => {
    assert.equal(
      commitPrefix(
        withDependabotYml(GITHUB_ACTIONS_AT_ROOT, NPM_IN_A_PACKAGE, {
          ecosystem: 'npm',
          directories: ['/packages/*', '/'],
          commitMessage: { prefix: 'build(deps):' }
        })
      ),
      'build(deps):'
    )
  })

  it('returns chore: when the root npm entry sets no commit-message', () => {
    assert.equal(
      commitPrefix(
        withDependabotYml(
          GITHUB_ACTIONS_AT_ROOT,
          NPM_IN_A_PACKAGE,
          { ecosystem: 'npm', directory: '/' },
          DOCKER_AT_ROOT
        )
      ),
      'chore:'
    )
  })

  it("returns chore: when the root npm entry's commit-message sets only prefix-development", () => {
    assert.equal(
      commitPrefix(
        withDependabotYml(GITHUB_ACTIONS_AT_ROOT, {
          ecosystem: 'npm',
          directory: '/',
          commitMessage: { 'prefix-development': 'dev' }
        })
      ),
      'chore:'
    )
  })

  it('returns chore: when no npm entry is for the repository root', () => {
    assert.equal(
      commitPrefix(
        withDependabotYml(
          GITHUB_ACTIONS_AT_ROOT,
          NPM_IN_A_PACKAGE,
          NPM_IN_PACKAGES,
          DOCKER_AT_ROOT
        )
      ),
      'chore:'
    )
  })

  it('returns chore: when the repository has no Dependabot config', () => {
    assert.equal(commitPrefix(repository({})), 'chore:')
  })

  for (const [what, config] of [
    ['empty', ''],
    ['comment-only', '# Dependabot is configured elsewhere\n'],
    ['updates-less', 'version: 2\n']
  ]) {
    it(`returns chore: when .github/dependabot.yml is ${what}`, () => {
      assert.equal(
        commitPrefix(repository({ '.github/dependabot.yml': config })),
        'chore:'
      )
    })
  }

  describe('adds a colon only after a letter, digit, ) or ]', () => {
    for (const [prefix, expected] of [
      ['chore', 'chore:'],
      ['Build', 'Build:'],
      ['deps2', 'deps2:'],
      ['feat(deps)', 'feat(deps):'],
      ['[deps]', '[deps]:'],
      ['feat(deps):', 'feat(deps):'],
      ['deps-', 'deps-'],
      ['feat!', 'feat!']
    ]) {
      it(`writes the prefix ${prefix} as ${expected}`, () => {
        assert.equal(
          commitPrefix(
            withDependabotYml(GITHUB_ACTIONS_AT_ROOT, rootNpm(prefix))
          ),
          expected
        )
      })
    }
  })
})
