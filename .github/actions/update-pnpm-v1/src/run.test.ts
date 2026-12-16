import { describe, it, beforeEach, afterEach, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { getOctokit } from '@actions/github'
import type { PnpmRelease } from './registry.ts'
import type { Core, GitHub } from './types.ts'
import {
  EVERY_KIND_FILES,
  EVERY_KIND_FILES_AT_12_17_0,
  LOCKFILE_12_8_1,
  LOCKFILE_12_17_0,
  LOCKFILE_NO_ENV,
  PACKAGE_JSON_12_17_0,
  PACKAGE_JSON_NO_PACKAGE_MANAGER,
  PNPM_12_17_0_INTEGRITY,
  PNPM_RELEASES,
  WORKFLOW_REFUSALS,
  WORKFLOW_REFUSAL_STATUS,
  httpError,
  lockfilePinning
} from './fixtures.ts'

type ExecOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  ignoreReturnCode?: boolean
  silent?: boolean
  listeners?: { stdout?: (data: Buffer) => void }
}
type ExecResult = { exitCode: number; stdout: string; stderr: string }

const OWNER = 'example-org'
const REPO = 'example-repo'
/** The default branch, which is not called main here. */
const DEFAULT_BRANCH = 'develop'
/** The default branch's head, which the checkout is at. */
const HEAD = '5f1c2a7d9e0b3c4d5e6f708192a3b4c5d6e7f809'
const TREE = '8c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d'
/** The head GitHub reports for any branch but the default one. */
const OTHER_HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
/** What GitHub returns for the new tree and the new commit. */
const NEW_TREE = '1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e'
const NEW_COMMIT = '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b'
const DEFAULT_TOKEN = 'default-workflow-token'
const DAY = 24 * 60 * 60 * 1000

/** pnpm 12.17.0 as npm published it, which PNPM_RELEASES does not hold. */
const PNPM_12_17_0: PnpmRelease = {
  version: '12.17.0',
  published: new Date('2026-10-30T14:23:51.302Z'),
  integrity: PNPM_12_17_0_INTEGRITY
}
const RELEASES = [...PNPM_RELEASES, PNPM_12_17_0]

/**
 * The clock for most tests. 12.27.0 is 8d22h old here, 12.28.0 5d14h and
 * 12.29.0 3d11h, so B is 12.27.0 with the default inputs.
 */
const NOW = new Date('2026-12-13T12:00:00.000Z')

/**
 * The clock for the every-kind repository, whose pins EVERY_KIND_FILES_AT_12_17_0
 * moves to 12.17.0. 12.17.0 is 10 days old here, and 11.29.0 is not out yet.
 */
const EVERY_KIND_NOW = new Date('2026-11-10T00:00:00.000Z')

const publishedAt = (version: string) =>
  (RELEASES.find(release => release.version === version) as PnpmRelease)
    .published

/** How old `version` is at `now`. */
const ageAt = (version: string, now: Date) =>
  now.getTime() - publishedAt(version).getTime()

/** https://registry.npmjs.org/pnpm as npm serves it at `now`: only the versions published by then. */
function packumentAt(now: Date) {
  const published = RELEASES.filter(release => release.published <= now)
  return {
    _id: 'pnpm',
    name: 'pnpm',
    versions: Object.fromEntries(
      published.map(({ version, integrity }) => [
        version,
        {
          name: 'pnpm',
          version,
          dist: {
            tarball: `https://registry.npmjs.org/pnpm/-/pnpm-${version}.tgz`,
            integrity
          }
        }
      ])
    ),
    time: {
      created: '2013-03-08T23:25:56.611Z',
      modified: now.toISOString(),
      ...Object.fromEntries(
        published.map(({ version, published }) => [
          version,
          published.toISOString()
        ])
      )
    }
  }
}

/** A fetch that serves the pnpm packument as it is at `now`. */
const registryAt = (now: Date) =>
  mock.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    return url === 'https://registry.npmjs.org/pnpm'
      ? Response.json(packumentAt(now))
      : new Response('Not Found', { status: 404 })
  })

// --- The caller's checkout, git, npm and pnpm B ---------------------------

/** An entry of HEAD's tree, with its blob's bytes. */
interface TreeEntry {
  mode: string
  type: 'blob'
  object: string
  path: string
  /** Text, or raw bytes that need not be UTF-8. */
  content: string | Buffer
}

/** The caller's checkout of the default branch (`GITHUB_WORKSPACE`). */
let checkout: string
/** HEAD's tree in the checkout. */
let tree: TreeEntry[]
/**
 * Stubbed pnpm B: the version its `--version` call prints, and the
 * pnpm-lock.yaml it writes in the checkout as that call starts.
 */
let pnpmB: { prints: string; writes?: string }

/** Commits `files` at HEAD, and checks them out. */
async function repository(files: Iterable<readonly [string, string | Buffer]>) {
  tree = []
  for (const [file, content] of files) {
    const object = (tree.length + 1).toString(16).padStart(40, 'b')
    tree.push({ mode: '100644', type: 'blob', object, path: file, content })
    await mkdir(path.dirname(path.join(checkout, file)), { recursive: true })
    await writeFile(path.join(checkout, file), content)
  }
}

const ok = (stdout = ''): ExecResult => ({ exitCode: 0, stdout, stderr: '' })
const isHead = (revision: string) => revision === 'HEAD' || revision === HEAD

/** A git that reads HEAD's tree in the checkout. */
function git(
  subcommand: string,
  rest: string[],
  options: ExecOptions
): ExecResult | undefined {
  if (subcommand === 'rev-parse' && rest.length === 1) {
    if (isHead(rest[0])) {
      return ok(`${HEAD}\n`)
    }
    if (rest[0].endsWith('^{tree}') && isHead(rest[0].slice(0, -7))) {
      return ok(`${TREE}\n`)
    }
  }
  if (subcommand === 'ls-tree' && rest.includes('-r') && rest.some(isHead)) {
    return ok(
      tree
        .map(
          entry =>
            `${entry.mode} ${entry.type} ${entry.object}\t${entry.path}\0`
        )
        .join('')
    )
  }
  if (subcommand === 'cat-file' && rest.length === 2 && rest[0] === 'blob') {
    const entry = tree.find(
      ({ object, path }) =>
        rest[1] === object ||
        rest[1] === `HEAD:${path}` ||
        rest[1] === `${HEAD}:${path}`
    )
    if (entry) {
      // getExecOutput hands each chunk of stdout to a stdout listener.
      options.listeners?.stdout?.(Buffer.from(entry.content))
      return ok(entry.content.toString())
    }
  }
  return undefined
}

const getExecOutput = mock.fn(
  async (
    commandLine: string,
    args: string[] = [],
    options: ExecOptions = {}
  ): Promise<ExecResult> => {
    const words = /^git(\s|$)/.test(commandLine)
      ? [...commandLine.trim().split(/\s+/), ...args]
      : [commandLine, ...args]
    const [command, subcommand, ...rest] = words
    const unexpected = {
      exitCode: 128,
      stdout: '',
      stderr: `unexpected command: ${words.join(' ')}`
    }
    if (command === 'git') {
      return git(subcommand, rest, options) ?? unexpected
    }
    if (command === 'npm') {
      // npm installs pnpm B into its temp prefix, with pnpm's binary as its bin.
      const bin = path.join(
        rest[rest.indexOf('--prefix') + 1],
        'node_modules',
        '.bin'
      )
      await mkdir(bin, { recursive: true })
      await writeFile(path.join(bin, 'pnpm'), '\u007fELF')
      return ok()
    }
    if (path.basename(command) === 'pnpm' && subcommand === '--version') {
      if (pnpmB.writes !== undefined) {
        await writeFile(
          path.join(options.cwd ?? checkout, 'pnpm-lock.yaml'),
          pnpmB.writes
        )
      }
      return ok(`${pnpmB.prints}\n`)
    }
    if (
      path.basename(command) === 'pnpm' &&
      subcommand === 'install' &&
      rest.includes('--frozen-lockfile')
    ) {
      // pnpm B installs from the lockfile it left.
      return ok()
    }
    return unexpected
  }
)

mock.module('@actions/exec', { namedExports: { getExecOutput } })

/** The npm and pnpm commands the run made. */
const npmAndPnpmCalls = () =>
  getExecOutput.mock.calls
    .map(call => [call.arguments[0], ...(call.arguments[1] ?? [])].join(' '))
    .filter(line => /^npm\b/.test(line) || /(^|\/)pnpm\b/.test(line))

// --- GitHub ---------------------------------------------------------------

type Params = Record<string, unknown>

interface ApiCall {
  /** The token of the client the call was made with. */
  token: string
  method: string
  params: Params
}

/** Every call the run made to GitHub, in order. */
let api: ApiCall[]

/** The calls that would change the repository or its pull requests. */
const WRITES = [
  'git.createBlob',
  'git.createTree',
  'git.createCommit',
  'git.createRef',
  'git.updateRef',
  'pulls.create',
  'pulls.update'
]

const notFound = () =>
  Object.assign(new Error('Not Found'), { name: 'HttpError', status: 404 })

/** The error Octokit throws when createRef finds the branch already there. */
const referenceExists = () =>
  Object.assign(
    new Error(
      'Reference already exists - https://docs.github.com/rest/git/refs#create-a-reference'
    ),
    {
      name: 'HttpError',
      status: 422,
      response: {
        status: 422,
        data: {
          message: 'Reference already exists',
          documentation_url:
            'https://docs.github.com/rest/git/refs#create-a-reference',
          status: '422'
        }
      }
    }
  )

/** Where `auto-update-pnpm` points, or null when the branch does not exist. */
let branchHead: string | null
/** Where an open pull request's branch, or a concurrent run's, points. */
const BRANCH_HEAD = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c'

/** The open pull request from `auto-update-pnpm`, as GitHub lists it. */
const openPullRequest = (number: number, title: string) => ({
  number,
  title,
  state: 'open',
  html_url: `https://github.com/${OWNER}/${REPO}/pull/${number}`,
  head: { ref: 'auto-update-pnpm', label: `${OWNER}:auto-update-pnpm` },
  base: { ref: DEFAULT_BRANCH }
})

/** The open pull requests from `example-org:auto-update-pnpm`. */
let openPullRequests: ReturnType<typeof openPullRequest>[]

/**
 * A run that, between this run's getRef and its createRef, creates
 * `auto-update-pnpm` and then opens this pull request. Null for none.
 */
let concurrentRun: ReturnType<typeof openPullRequest> | null

/** A GitHub client for `token` whose every call is recorded with that token. */
function client(token: string) {
  const endpoint =
    (method: string, respond: (params: Params) => unknown) =>
    async (params: Params) => {
      api.push({ token, method, params })
      return respond(params)
    }
  return {
    rest: {
      repos: {
        get: endpoint('repos.get', () => ({
          data: {
            name: REPO,
            full_name: `${OWNER}/${REPO}`,
            default_branch: DEFAULT_BRANCH
          }
        })),
        getBranch: endpoint('repos.getBranch', ({ branch }) => ({
          data: {
            name: branch,
            commit: { sha: branch === DEFAULT_BRANCH ? HEAD : OTHER_HEAD }
          }
        }))
      },
      git: {
        createBlob: endpoint('git.createBlob', () => {
          throw new Error('createBlob is not stubbed')
        }),
        createTree: endpoint('git.createTree', () => ({
          data: { sha: NEW_TREE }
        })),
        createCommit: endpoint('git.createCommit', () => ({
          data: { sha: NEW_COMMIT }
        })),
        getRef: endpoint('git.getRef', ({ ref }) => {
          if (branchHead === null) {
            throw notFound()
          }
          return {
            data: {
              ref: `refs/${ref}`,
              object: { sha: branchHead, type: 'commit' }
            }
          }
        }),
        createRef: endpoint('git.createRef', ({ ref, sha }) => {
          if (concurrentRun !== null) {
            branchHead = BRANCH_HEAD
            openPullRequests = [concurrentRun]
            throw referenceExists()
          }
          return { data: { ref, object: { sha, type: 'commit' } } }
        }),
        updateRef: endpoint('git.updateRef', ({ ref, sha }) => ({
          data: { ref: `refs/${ref}`, object: { sha, type: 'commit' } }
        }))
      },
      pulls: {
        // GitHub lists a head's pull requests only for `head: <owner>:<branch>`,
        // and only open ones unless `state` asks for others.
        list: endpoint('pulls.list', ({ head, state }) => ({
          data:
            head === `${OWNER}:auto-update-pnpm` && (state ?? 'open') === 'open'
              ? openPullRequests
              : []
        })),
        create: endpoint('pulls.create', () => ({
          data: {
            number: 42,
            html_url: `https://github.com/${OWNER}/${REPO}/pull/42`
          }
        })),
        update: endpoint('pulls.update', () => ({ data: {} }))
      }
    }
  }
}

const getOctokitStub = mock.fn(
  (token: string) => client(token) as unknown as ReturnType<typeof getOctokit>
)

const github = {
  context: {
    repo: { owner: OWNER, repo: REPO }
  },
  getOctokit: getOctokitStub
} as unknown as GitHub

const callsTo = (method: string) => api.filter(call => call.method === method)
const writes = () => api.filter(call => WRITES.includes(call.method))

/** The files of the one tree the run committed, by path. */
function committedFiles(): Record<string, string> {
  const trees = callsTo('git.createTree')
  assert.equal(trees.length, 1, 'createTree calls')
  const entries = trees[0].params.tree as { path: string; content: string }[]
  return Object.fromEntries(entries.map(entry => [entry.path, entry.content]))
}

/** The parameters of the one pull request the run opened. */
function openedPullRequest(): Params {
  const created = callsTo('pulls.create')
  assert.equal(created.length, 1, 'pulls.create calls')
  return created[0].params
}

// --- core -----------------------------------------------------------------

/** The action's inputs, as the runner sets them from the caller's `with:` and action.yml's defaults. */
let inputs: Record<string, string>

const getInput = mock.fn((name: string) => inputs[name] ?? '')
/** Reads a boolean input as @actions/core does. */
const getBooleanInput = mock.fn((name: string) => {
  const value = getInput(name)
  if (['true', 'True', 'TRUE'].includes(value)) {
    return true
  }
  if (['false', 'False', 'FALSE'].includes(value)) {
    return false
  }
  throw new TypeError(
    `Input does not meet YAML 1.2 "Core Schema" specification: ${name}\nSupport boolean input list: \`true | True | TRUE | false | False | FALSE\``
  )
})
const info = mock.fn<(message: string) => void>()
const warning = mock.fn<(message: string) => void>()
const setFailed = mock.fn<(message: string | Error) => void>()
const core = {
  getInput,
  getBooleanInput,
  info,
  warning,
  setFailed
} as unknown as Core

const infos = () => info.mock.calls.map(call => String(call.arguments[0]))
const warnings = () => warning.mock.calls.map(call => String(call.arguments[0]))

/** Fails, showing setFailed's message, when the run failed. */
function assertSucceeded() {
  assert.equal(
    setFailed.mock.callCount(),
    0,
    `setFailed: ${setFailed.mock.calls[0]?.arguments[0]}`
  )
}

const { default: run } = await import('./run.ts')

/** The fetch stub of the last run. */
let registry: ReturnType<typeof registryAt>

/** Runs the action at `now`, in the checkout, with the registry as it was then. */
function runAt(now: Date) {
  registry = registryAt(now)
  return run(core, github, { cwd: checkout, now, fetch: registry })
}

// --- Repositories ---------------------------------------------------------

/** A root package.json pinned to pnpm `version`, with no hash suffix. */
const packageJson = (version: string) => `{
  "name": "example-app",
  "private": true,
  "packageManager": "pnpm@${version}"
}
`

const argDockerfile = (version: string) =>
  `FROM node:24-slim\nARG PNPM_VERSION=${version}\nRUN npm install -g pnpm@\${PNPM_VERSION}\n`

const npmDockerfile = (version: string) =>
  `FROM node:24-slim\nRUN npm install --global pnpm@${version}\nCOPY . /app\n`

const actionSetupWorkflow = (version: string) => `name: CI
on: [pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
        with:
          version: '${version}'
      - run: pnpm test
`

/** A repository pinned at 11.5.1: its packageManager and a Dockerfile. */
const AT_11_5_1 = [
  ['package.json', packageJson('11.5.1')],
  ['Dockerfile', argDockerfile('11.5.1')]
] as const

/** A repository pinned at 12.8.1: its packageManager and a Dockerfile. */
const AT_12_8_1 = [
  ['package.json', packageJson('12.8.1')],
  ['Dockerfile', argDockerfile('12.8.1')]
] as const

/** The title, and commit message, of a bump of AT_12_8_1 to 12.27.0. */
const TITLE_12_8_1_TO_12_27_0 = 'chore: bump pnpm from 12.8.1 to 12.27.0'

/** The pnpm release-notes links in `body`, each once, in order. */
const releaseLinks = (body: string) => [
  ...new Set(
    body.match(/https:\/\/github\.com\/pnpm\/pnpm\/releases\/tag\/v[^\s)\]>]+/g)
  )
]

/** Files beside EVERY_KIND_FILES that mention pnpm but hold no pin the action updates. */
const DECOYS = [
  ['packages/app/package.json', '{\n  "packageManager": "pnpm@12.8.1"\n}\n'],
  ['docs/setup.md', 'This project requires pnpm 12.8.1.\n'],
  ['.npmrc', 'engine-strict=true\n']
] as const

/** A lockfile's second YAML document, after its env document. */
function secondDocument(lockfile: string): string {
  const separator = lockfile.indexOf('\n---\n')
  assert.ok(separator > 0, 'the lockfile has a second YAML document')
  return lockfile.slice(separator + '\n---\n'.length)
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

describe('run', () => {
  beforeEach(async () => {
    checkout = await mkdtemp(path.join(os.tmpdir(), 'update-pnpm-run-'))
    tree = []
    api = []
    inputs = {
      token: DEFAULT_TOKEN,
      'ignore-release-age': 'false',
      'hold-major': 'false'
    }
    pnpmB = { prints: '12.27.0' }
    branchHead = null
    openPullRequests = []
    concurrentRun = null
    for (const stub of [
      getExecOutput,
      getOctokitStub,
      getInput,
      getBooleanInput,
      info,
      warning,
      setFailed
    ]) {
      stub.mock.resetCalls()
    }
  })

  afterEach(async () => {
    await rm(checkout, { recursive: true, force: true })
  })

  for (const input of ['ignore-release-age', 'hold-major']) {
    it(`fails early, naming ${input}, when ${input} is not a boolean`, async () => {
      inputs[input] = 'yes'
      await repository([...EVERY_KIND_FILES])

      await runAt(EVERY_KIND_NOW)

      assert.equal(setFailed.mock.callCount(), 1, 'setFailed calls')
      assert.match(String(setFailed.mock.calls[0].arguments[0]), RegExp(input))
      assert.equal(getOctokitStub.mock.callCount(), 0, 'GitHub clients built')
      assert.equal(registry.mock.callCount(), 0, 'registry requests')
      assert.equal(getExecOutput.mock.callCount(), 0, 'commands run')
    })
  }

  describe('for a repository with every kind of pin below B, 12.17.0', () => {
    beforeEach(async () => {
      await repository([...EVERY_KIND_FILES, ...DECOYS])
      // pnpm B records its own entries in pnpm-lock.yaml.
      pnpmB = { prints: '12.17.0', writes: LOCKFILE_12_17_0 }
    })

    it('sets every pin to B in one commit', async () => {
      await runAt(EVERY_KIND_NOW)

      assertSucceeded()
      const committed = committedFiles()
      for (const [file, content] of EVERY_KIND_FILES_AT_12_17_0) {
        assert.equal(committed[file], content, `${file} at 12.17.0`)
      }
      const commits = callsTo('git.createCommit')
      assert.equal(commits.length, 1, 'createCommit calls')
      assert.equal(commits[0].params.tree, NEW_TREE)
      assert.deepEqual(commits[0].params.parents, [HEAD])
      assert.equal(callsTo('git.createTree')[0].params.base_tree, TREE)
    })

    it('commits only the files with a pin, and a pnpm-lock.yaml whose second document is byte-identical', async () => {
      await runAt(EVERY_KIND_NOW)

      assertSucceeded()
      const committed = committedFiles()
      assert.deepEqual(
        Object.keys(committed).sort(),
        [...EVERY_KIND_FILES_AT_12_17_0.keys()].sort()
      )
      for (const [decoy] of DECOYS) {
        assert.ok(!(decoy in committed), `${decoy} is not committed`)
      }
      const before = secondDocument(LOCKFILE_12_8_1)
      assert.match(before, /^ {2}pnpm@12\.8\.1:$/m)
      assert.equal(secondDocument(committed['pnpm-lock.yaml']), before)
    })

    it('titles the commit and the pull request `chore: bump pnpm from 12.8.1 to 12.17.0`, from auto-update-pnpm into the default branch', async () => {
      await runAt(EVERY_KIND_NOW)

      assertSucceeded()
      const pullRequest = openedPullRequest()
      const title = 'chore: bump pnpm from 12.8.1 to 12.17.0'
      assert.equal(pullRequest.title, title)
      assert.equal(pullRequest.head, 'auto-update-pnpm')
      assert.equal(pullRequest.base, DEFAULT_BRANCH)
      const commits = callsTo('git.createCommit')
      assert.equal(commits.length, 1, 'createCommit calls')
      assert.equal(commits[0].params.message, title)
    })

    it('fails, naming the entry, and makes no write to GitHub, when pnpm B also changes a non-pnpm entry of pnpm-lock.yaml', async () => {
      const changed = LOCKFILE_12_17_0.replace(
        /( {2}ms@2\.1\.3:\n {4}resolution: \{integrity: )[^}]+\}/,
        '$1sha512-changed==}'
      )
      assert.notEqual(changed, LOCKFILE_12_17_0)
      pnpmB = { prints: '12.17.0', writes: changed }

      await runAt(EVERY_KIND_NOW)

      assert.equal(setFailed.mock.callCount(), 1, 'setFailed calls')
      assert.match(
        String(setFailed.mock.calls[0].arguments[0]),
        /ms@2\.1\.3/,
        'the message names the entry'
      )
      assert.deepEqual(
        writes().map(call => call.method),
        [],
        'writes to GitHub'
      )
    })
  })

  it('opens a pull request from 11.5.1 to the newer major, 12.27.0, whose body says it is a major bump from 11 to 12', async () => {
    assert.ok(ageAt('12.27.0', NOW) >= 7 * DAY, '12.27.0 qualifies')
    assert.ok(ageAt('12.28.0', NOW) < 7 * DAY, '12.28.0 does not')
    await repository(AT_11_5_1)

    await runAt(NOW)

    assertSucceeded()
    const pullRequest = openedPullRequest()
    assert.equal(pullRequest.title, 'chore: bump pnpm from 11.5.1 to 12.27.0')
    const body = String(pullRequest.body)
    assert.ok(
      majorBumpSentence(body, 11, 12),
      `a sentence says this is a major bump from 11 to 12:\n${body}`
    )
  })

  it('opens a pull request from the lowest Dockerfile pin, running no npm or pnpm, when there is no root packageManager', async () => {
    await repository([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      ['pnpm-lock.yaml', LOCKFILE_NO_ENV],
      ['Dockerfile', argDockerfile('11.5.1')],
      ['docker/api.Dockerfile', npmDockerfile('12.10.0')]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.equal(
      openedPullRequest().title,
      'chore: bump pnpm from 11.5.1 to 12.27.0'
    )
    assert.deepEqual(committedFiles(), {
      Dockerfile: argDockerfile('12.27.0'),
      'docker/api.Dockerfile': npmDockerfile('12.27.0')
    })
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('logs that every pin is at B, and succeeds without writing to GitHub or running npm or pnpm, when every pin is already at B', async () => {
    await repository([
      ['package.json', packageJson('12.27.0')],
      ['pnpm-lock.yaml', lockfilePinning('12.27.0')],
      ['Dockerfile', argDockerfile('12.27.0')],
      ['.github/workflows/ci.yml', actionSetupWorkflow('12.27.0')]
    ])

    await runAt(NOW)

    assert.ok(
      infos().some(
        message => /\balready\b/i.test(message) && message.includes('12.27.0')
      ),
      `a log line says every pin is already at 12.27.0:\n${infos().join('\n')}`
    )
    assertSucceeded()
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('logs that there is no pin, and succeeds without writing to GitHub or running npm or pnpm, when the repository has no pin', async () => {
    await repository([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      ['README.md', 'Install pnpm 12.8.1 first.\n'],
      [
        'docker/e2e.Dockerfile',
        'FROM node:24-slim\nARG pnpm_version\nRUN npm install -g pnpm@${pnpm_version}\n'
      ],
      [
        '.github/workflows/ci.yml',
        `name: CI
on: [pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
      - run: pnpm test
`
      ]
    ])

    await runAt(NOW)

    assert.ok(
      infos().some(message => /\b(no|0)\b.*\bpins?\b/i.test(message)),
      `a log line says the repository has no pin:\n${infos().join('\n')}`
    )
    assertSucceeded()
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('builds its GitHub client from the token input, pat-123, and makes every ref write and pull-request call with it', async () => {
    inputs.token = 'pat-123'
    await repository(AT_11_5_1)

    await runAt(NOW)

    assertSucceeded()
    const tokens = getOctokitStub.mock.calls.map(call => call.arguments[0])
    assert.ok(tokens.length > 0, 'getOctokit was not called')
    assert.deepEqual(
      [...new Set(tokens)],
      ['pat-123'],
      'getOctokit receives only the token input'
    )
    assert.equal(callsTo('git.createRef').length, 1, 'createRef calls')
    assert.equal(callsTo('pulls.create').length, 1, 'pulls.create calls')
    const refAndPullCalls = api.filter(
      call => /^git\.\w+Ref$/.test(call.method) || /^pulls\./.test(call.method)
    )
    assert.deepEqual(
      refAndPullCalls.filter(call => call.token !== 'pat-123'),
      [],
      'ref and pull-request calls made with another client'
    )
  })

  it('fails, naming .github/workflows/format.yml, saying to pass a token that can change workflows and quoting GitHub, and opens or updates no pull request, when GitHub refuses to let the token change that workflow', async () => {
    const workflow = '.github/workflows/format.yml'
    const refusal = WORKFLOW_REFUSALS['GitHub App token']
    await repository([...AT_12_8_1, [workflow, actionSetupWorkflow('12.8.1')]])
    getOctokitStub.mock.mockImplementationOnce(token => {
      const refusing = client(token)
      refusing.rest.git.createTree = async (params: Params) => {
        api.push({ token, method: 'git.createTree', params })
        throw httpError(
          WORKFLOW_REFUSAL_STATUS,
          refusal,
          'https://docs.github.com/rest/git/trees#create-a-tree'
        )
      }
      return refusing as unknown as ReturnType<typeof getOctokit>
    })

    await runAt(NOW)

    const trees = callsTo('git.createTree')
    assert.equal(trees.length, 1, 'createTree calls')
    assert.ok(
      (trees[0].params.tree as { path: string }[]).some(
        entry => entry.path === workflow
      ),
      `the plan changes ${workflow}`
    )
    assert.equal(callsTo('pulls.create').length, 0, 'pulls.create calls')
    assert.equal(callsTo('pulls.update').length, 0, 'pulls.update calls')
    assert.equal(setFailed.mock.callCount(), 1, 'setFailed calls')
    const message = String(setFailed.mock.calls[0].arguments[0])
    assert.ok(message.includes(refusal), `quotes GitHub's message:\n${message}`)
    // What the message says besides GitHub's own words.
    const own = message.split(refusal).join('')
    assert.ok(
      own.includes(workflow),
      `names ${workflow} besides GitHub's message:\n${message}`
    )
    for (const [what, pattern] of [
      ['a token', /\btoken\b/i],
      ['a personal access token', /\b(PAT|personal access token)\b/i],
      ['`workflow` scope', /\bworkflow`? scope\b/],
      ['a GitHub App token', /\bApp\b/],
      ['`workflows: write`', /\bworkflows: write\b/]
    ] as const) {
      assert.match(
        own,
        pattern,
        `says to pass ${what}, besides GitHub's message:\n${message}`
      )
    }
  })

  it('with ignore-release-age true, opens a pull request to 12.29.0, published under 7 days before the clock', async () => {
    assert.ok(ageAt('12.29.0', NOW) < 7 * DAY, '12.29.0 is under 7 days old')
    inputs['ignore-release-age'] = 'true'
    await repository(AT_11_5_1)

    await runAt(NOW)

    assertSucceeded()
    assert.equal(
      openedPullRequest().title,
      'chore: bump pnpm from 11.5.1 to 12.29.0'
    )
  })

  it('with hold-major true and A = 11.5.1, opens a pull request to an 11.x version, 11.29.0, though 12.27.0 qualifies', async () => {
    assert.ok(ageAt('12.27.0', NOW) >= 7 * DAY, '12.27.0 qualifies')
    inputs['hold-major'] = 'true'
    await repository(AT_11_5_1)

    await runAt(NOW)

    assertSucceeded()
    assert.equal(
      openedPullRequest().title,
      'chore: bump pnpm from 11.5.1 to 11.29.0'
    )
  })

  it("succeeds without writing to GitHub or running npm or pnpm when hold-major is true and A's major has no stable release", async () => {
    inputs['hold-major'] = 'true'
    await repository([['package.json', packageJson('13.0.0-alpha.0')]])

    await runAt(NOW)

    assertSucceeded()
    assert.equal(registry.mock.callCount(), 1, 'registry requests')
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('opens a pull request for the Dockerfile pins of a repository with no root package.json', async () => {
    await repository([['Dockerfile', argDockerfile('11.5.1')]])

    await runAt(NOW)

    assertSucceeded()
    assert.equal(
      openedPullRequest().title,
      'chore: bump pnpm from 11.5.1 to 12.27.0'
    )
    assert.deepEqual(committedFiles(), { Dockerfile: argDockerfile('12.27.0') })
  })

  it("succeeds without writing to GitHub or running npm or pnpm when pnpm-lock.yaml's pin is the only one below B and there is no root packageManager to move it with", async () => {
    await repository([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      ['pnpm-lock.yaml', lockfilePinning('12.8.1')],
      ['Dockerfile', argDockerfile('12.27.0')]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it("commits the pnpm-lock.yaml pnpm B leaves when the checkout already holds B's package.json and pnpm-lock.yaml from an earlier run", async () => {
    await repository([...EVERY_KIND_FILES])
    // An earlier run in this checkout wrote both files, then failed.
    await writeFile(path.join(checkout, 'package.json'), PACKAGE_JSON_12_17_0)
    await writeFile(path.join(checkout, 'pnpm-lock.yaml'), LOCKFILE_12_17_0)
    // pnpm B runs on the committed pnpm-lock.yaml, and records itself there.
    pnpmB = { prints: '12.17.0', writes: LOCKFILE_12_17_0 }

    await runAt(EVERY_KIND_NOW)

    assertSucceeded()
    assert.deepEqual(
      committedFiles(),
      Object.fromEntries(EVERY_KIND_FILES_AT_12_17_0)
    )
  })

  it('succeeds without writing to GitHub or running npm or pnpm, warning why, when the root package.json declares an engines.pnpm that B does not satisfy', async () => {
    await repository([
      [
        'package.json',
        '{\n  "name": "example-app",\n  "packageManager": "pnpm@11.1.2",\n  "engines": {\n    "pnpm": "11.1.2"\n  }\n}\n'
      ],
      ['Dockerfile', argDockerfile('11.1.2')]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.ok(
      warnings().some(message => message.includes('engines.pnpm')),
      `a warning names engines.pnpm:\n${warnings().join('\n')}`
    )
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('opens a pull request when the root package.json declares an engines.pnpm range that B satisfies', async () => {
    await repository([
      [
        'package.json',
        '{\n  "name": "example-app",\n  "packageManager": "pnpm@11.5.1",\n  "engines": {\n    "pnpm": ">=11"\n  }\n}\n'
      ],
      ['Dockerfile', argDockerfile('11.5.1')]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.equal(
      openedPullRequest().title,
      'chore: bump pnpm from 11.5.1 to 12.27.0'
    )
  })

  it("succeeds without writing to GitHub or running npm or pnpm, warning with the value, when the root packageManager's Corepack hash is not +sha512", async () => {
    const value = 'pnpm@11.5.1+sha256.0123456789abcdef'
    await repository([
      ['package.json', `{\n  "packageManager": "${value}"\n}\n`],
      ['Dockerfile', argDockerfile('11.5.1')]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.ok(
      warnings().some(message => message.includes(value)),
      `a warning names ${value}:\n${warnings().join('\n')}`
    )
    assert.deepEqual(
      writes().map(call => call.method),
      [],
      'writes to GitHub'
    )
    assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
  })

  it('warns, naming it, when it leaves out a candidate file whose bytes are not UTF-8', async () => {
    await repository([
      ...AT_12_8_1,
      [
        'docker/app.Dockerfile',
        Buffer.concat([
          Buffer.from('# Maintainer: Ren'),
          Buffer.from([0xe9]),
          Buffer.from('\nARG PNPM_VERSION=12.8.1\n')
        ])
      ]
    ])

    await runAt(NOW)

    assertSucceeded()
    assert.ok(
      warnings().some(message => message.includes('docker/app.Dockerfile')),
      `a warning names docker/app.Dockerfile:\n${warnings().join('\n')}`
    )
  })

  it('leaves pnpm-lock.yaml out of the commit and the changed-file list when pnpm B leaves it unchanged', async () => {
    inputs['hold-major'] = 'true'
    await repository([...AT_11_5_1, ['pnpm-lock.yaml', LOCKFILE_NO_ENV]])
    pnpmB = { prints: '11.29.0' }

    await runAt(NOW)

    assertSucceeded()
    assert.deepEqual(Object.keys(committedFiles()).sort(), [
      'Dockerfile',
      'package.json'
    ])
    assert.doesNotMatch(String(openedPullRequest().body), /pnpm-lock\.yaml/)
  })

  it('commits an executable Dockerfile with its executable mode', async () => {
    await repository(AT_12_8_1)
    tree = tree.map(entry =>
      entry.path === 'Dockerfile' ? { ...entry, mode: '100755' } : entry
    )

    await runAt(NOW)

    assertSucceeded()
    const [{ params }] = callsTo('git.createTree')
    const entries = params.tree as { path: string; mode: string }[]
    assert.deepEqual(
      Object.fromEntries(entries.map(entry => [entry.path, entry.mode])),
      { 'package.json': '100644', Dockerfile: '100755' }
    )
  })

  it("titles the commit and the pull request with the Dependabot npm entry's prefix, `feat(deps):`, and lists exactly the committed files in the body", async () => {
    await repository([
      ...AT_12_8_1,
      [
        '.github/dependabot.yml',
        "version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule:\n      interval: weekly\n    commit-message:\n      prefix: 'feat(deps):'\n"
      ]
    ])

    await runAt(NOW)

    assertSucceeded()
    const title = 'feat(deps): bump pnpm from 12.8.1 to 12.27.0'
    const pullRequest = openedPullRequest()
    assert.equal(pullRequest.title, title)
    assert.equal(callsTo('git.createCommit')[0].params.message, title)
    const body = String(pullRequest.body)
    const changed = body
      .slice(body.indexOf('## Changed files'))
      .match(/^- `[^`]+`$/gm)
      ?.map(line => line.slice(3, -1))
    assert.deepEqual(
      changed?.sort(),
      Object.keys(committedFiles()).sort(),
      `the changed-file list:\n${body}`
    )
  })

  describe('with a pull request from auto-update-pnpm already open', () => {
    beforeEach(async () => {
      assert.ok(ageAt('12.27.0', NOW) >= 7 * DAY, '12.27.0 qualifies')
      assert.ok(ageAt('12.28.0', NOW) < 7 * DAY, '12.28.0 does not')
      await repository(AT_12_8_1)
    })

    it('updates the open pull request proposing 12.26.0 in place for the newer B, 12.27.0, and opens no second one', async () => {
      branchHead = BRANCH_HEAD
      openPullRequests = [
        openPullRequest(7, 'chore: bump pnpm from 12.8.1 to 12.26.0')
      ]

      await runAt(NOW)

      assertSucceeded()
      assert.equal(callsTo('pulls.create').length, 0, 'pulls.create calls')
      const commits = callsTo('git.createCommit')
      assert.equal(commits.length, 1, 'createCommit calls')
      assert.equal(commits[0].params.message, TITLE_12_8_1_TO_12_27_0)
      const moved = callsTo('git.updateRef')
      assert.equal(moved.length, 1, 'updateRef calls')
      assert.equal(moved[0].params.ref, 'heads/auto-update-pnpm')
      assert.equal(moved[0].params.sha, NEW_COMMIT)
      assert.equal(moved[0].params.force, true)
      assert.equal(callsTo('git.createRef').length, 0, 'createRef calls')

      const updates = callsTo('pulls.update')
      assert.equal(updates.length, 1, 'pulls.update calls')
      const { params } = updates[0]
      assert.equal(params.pull_number, 7)
      assert.equal(params.title, TITLE_12_8_1_TO_12_27_0)
      assert.deepEqual(
        releaseLinks(String(params.body)),
        ['12.9.0', '12.17.0', '12.26.0', '12.27.0'].map(
          version => `https://github.com/pnpm/pnpm/releases/tag/v${version}`
        ),
        'the body links every release up to v12.27.0'
      )
    })

    for (const proposes of ['12.29.0', '12.27.0']) {
      it(`leaves the open pull request proposing ${proposes} unchanged, writing nothing, and succeeds when B is 12.27.0`, async () => {
        branchHead = BRANCH_HEAD
        openPullRequests = [
          openPullRequest(7, `chore: bump pnpm from 12.8.1 to ${proposes}`)
        ]

        await runAt(NOW)

        assertSucceeded()
        assert.deepEqual(
          writes().map(call => call.method),
          [],
          'writes to GitHub'
        )
      })
    }

    it('runs no npm or pnpm, and writes nothing, when the open pull request already proposes B and the lockfile step would run', async () => {
      await repository([...AT_12_8_1, ['pnpm-lock.yaml', LOCKFILE_12_8_1]])
      branchHead = BRANCH_HEAD
      openPullRequests = [openPullRequest(7, TITLE_12_8_1_TO_12_27_0)]

      await runAt(NOW)

      assertSucceeded()
      assert.deepEqual(npmAndPnpmCalls(), [], 'npm and pnpm calls')
      assert.deepEqual(
        writes().map(call => call.method),
        [],
        'writes to GitHub'
      )
    })

    it('re-reads the open pull requests, and opens no second one, when createRef finds auto-update-pnpm already created by a concurrent run', async () => {
      // getRef answers 404. Then a concurrent run creates the branch and
      // opens its pull request for the same B before this run's createRef.
      concurrentRun = openPullRequest(8, TITLE_12_8_1_TO_12_27_0)

      await runAt(NOW)

      const methods = api.map(call => call.method)
      const createRef = methods.indexOf('git.createRef')
      assert.ok(
        createRef >= 0,
        `createRef was not called: ${methods.join(', ')}`
      )
      const reread = methods.lastIndexOf('pulls.list')
      assert.ok(
        reread > createRef,
        `the open pull requests are read again after createRef fails: ${methods.join(', ')}`
      )
      assert.equal(callsTo('pulls.create').length, 0, 'pulls.create calls')
      assert.deepEqual(
        api
          .slice(reread)
          .filter(call => WRITES.includes(call.method))
          .map(call => call.method),
        [],
        "writes after re-reading the concurrent run's pull request, which proposes B"
      )
      assertSucceeded()
    })
  })
})
