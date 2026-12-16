import { describe, it, beforeEach, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import type { getOctokit } from '@actions/github'

type ExecOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  ignoreReturnCode?: boolean
  silent?: boolean
  listeners?: { stdout?: (data: Buffer) => void }
}
type ExecResult = { exitCode: number; stdout: string; stderr: string }

/** An entry of HEAD's tree, as `git ls-tree -r` lists it, with its blob's bytes. */
interface TreeEntry {
  mode: string
  type: 'blob' | 'commit'
  object: string
  path: string
  /** The blob's bytes: text, or raw bytes that need not be UTF-8. */
  content: string | Buffer
}

const CHECKOUT = '/home/runner/work/example-repo/example-repo'
const OWNER = 'example-org'
const REPO = 'example-repo'
const BRANCH = 'main'
const HEAD = '5f1c2a7d9e0b3c4d5e6f708192a3b4c5d6e7f809'
const TREE = '8c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d'
const OTHER_HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

/** HEAD's tree in the stubbed checkout. */
let tree: TreeEntry[]
/** The default branch's head on GitHub. */
let branchHead: string
/** The paths whose committed bytes the action read. */
let reads: string[]
/** What every git command returns instead, as when the checkout is broken. Null for none. */
let failing: ExecResult | null

let objects = 0
/** A tracked file; a symlink when `mode` is 120000, where `content` is its target. */
function file(
  path: string,
  content: string | Buffer,
  mode = '100644'
): TreeEntry {
  objects += 1
  const object = objects.toString(16).padStart(40, 'b')
  return { mode, type: 'blob', object, path, content }
}

/** A submodule: a commit, not a blob, in HEAD's tree. */
function submodule(path: string): TreeEntry {
  objects += 1
  const object = objects.toString(16).padStart(40, 'c')
  return { mode: '160000', type: 'commit', object, path, content: '' }
}

const ok = (stdout: string): ExecResult => ({ exitCode: 0, stdout, stderr: '' })

const isHead = (revision: string) => revision === 'HEAD' || revision === HEAD

/**
 * A git that answers `rev-parse HEAD`, `rev-parse HEAD^{tree}`,
 * `ls-tree -r -z HEAD` and `cat-file blob <object or HEAD:path>` for the
 * stubbed checkout, recording every blob read.
 */
const getExecOutput = mock.fn(
  async (
    commandLine: string,
    args: string[] = [],
    options: ExecOptions = {}
  ): Promise<ExecResult> => {
    const [command, subcommand, ...rest] = [
      ...commandLine.trim().split(/\s+/),
      ...args
    ]
    const unexpected = {
      exitCode: 128,
      stdout: '',
      stderr: `unexpected command: ${[commandLine, ...args].join(' ')}`
    }
    if (command !== 'git') {
      return unexpected
    }
    if (failing !== null) {
      return failing
    }
    if (subcommand === 'rev-parse' && rest.length === 1) {
      if (isHead(rest[0])) {
        return ok(`${HEAD}\n`)
      }
      if (rest[0].endsWith('^{tree}') && isHead(rest[0].slice(0, -7))) {
        return ok(`${TREE}\n`)
      }
    }
    if (
      subcommand === 'ls-tree' &&
      rest.length === 3 &&
      rest.includes('-r') &&
      rest.includes('-z') &&
      rest.some(isHead)
    ) {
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
        reads.push(entry.path)
        if (entry.type === 'blob') {
          // getExecOutput hands each chunk of stdout to a stdout listener.
          const bytes = Buffer.from(entry.content)
          options.listeners?.stdout?.(bytes)
          return ok(bytes.toString('utf8'))
        }
      }
    }
    return unexpected
  }
)

mock.module('@actions/exec', { namedExports: { getExecOutput } })

const getBranch = mock.fn(
  async (params: { owner: string; repo: string; branch: string }) => ({
    data: { name: params.branch, commit: { sha: branchHead } }
  })
)
const octokit = { rest: { repos: { getBranch } } } as unknown as ReturnType<
  typeof getOctokit
>

const { default: readRepoFiles } = await import('./repoFiles.ts')

const warn = mock.fn<(message: string) => void>()

const read = () =>
  readRepoFiles({
    cwd: CHECKOUT,
    octokit,
    owner: OWNER,
    repo: REPO,
    branch: BRANCH,
    warn
  })

/** The distinct paths read, sorted. */
const readPaths = () => [...new Set(reads)].sort()

/** Each entry's path and content, as the action should return them. */
const contents = (entries: TreeEntry[]) =>
  Object.fromEntries(entries.map(({ path, content }) => [path, content]))

describe('readRepoFiles', () => {
  beforeEach(() => {
    tree = []
    branchHead = HEAD
    reads = []
    failing = null
    getExecOutput.mock.resetCalls()
    getBranch.mock.resetCalls()
    warn.mock.resetCalls()
  })

  it('reads the root package.json and pnpm-lock.yaml, Dockerfiles, workflows, action.yml files and the Dependabot config, and no other file', async () => {
    const candidates = [
      file('package.json', '{\n  "packageManager": "pnpm@12.8.1"\n}\n'),
      file('pnpm-lock.yaml', "lockfileVersion: '9.0'\n"),
      file('Dockerfile', 'FROM node:24-slim\nARG PNPM_VERSION=11.5.1\n'),
      file('docker/api.Dockerfile', 'RUN npm install -g pnpm@10.33.0\n'),
      file('a/b/Dockerfile.ci', 'RUN npm install --global pnpm@12.10.0\n'),
      file('services/web app/Dockerfile', 'FROM node:24\n'),
      file('.github/workflows/x.yaml', 'name: X\n'),
      file('.github/workflows/ci.yml', 'name: CI\n'),
      file('tools/setup/action.yaml', 'name: Set up\n'),
      file('.github/actions/install/action.yml', 'name: Install\n'),
      file('.github/dependabot.yaml', 'version: 2\n')
    ]
    const others = [
      file('README.md', 'Run `npm install -g pnpm@12.8.1` first.\n'),
      file('.npmrc', 'engine-strict=true\n'),
      file(
        'packages/app/package.json',
        '{ "packageManager": "pnpm@11.5.1" }\n'
      ),
      file('packages/app/pnpm-lock.yaml', "lockfileVersion: '9.0'\n"),
      file('docs/setup.md', 'requires pnpm 12.8.1\n'),
      file('docs/Dockerfile-guide.md', 'ARG PNPM_VERSION=11.5.1\n'),
      file('.github/workflows/README.md', '# Workflows\n'),
      file('ci/release-action.yml', 'version: 10.32.1\n'),
      file('src/index.ts', "export const pnpm = '12.8.1'\n")
    ]
    tree = [...others.slice(0, 4), ...candidates, ...others.slice(4)]

    const { files } = await read()

    assert.deepEqual(Object.fromEntries(files), contents(candidates))
    assert.deepEqual(readPaths(), candidates.map(({ path }) => path).sort())
    const directories = getExecOutput.mock.calls.map(
      call => call.arguments[2]?.cwd
    )
    assert.ok(directories.length > 0, 'ran no git command')
    assert.deepEqual(
      [...new Set(directories)],
      [CHECKOUT],
      'every git command runs in the checkout'
    )
  })

  it('skips symlinks (mode 120000), even when they are named like a candidate', async () => {
    const regular = [
      file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n'),
      file('Dockerfile', 'ARG PNPM_VERSION=11.5.1\n')
    ]
    tree = [
      ...regular,
      file('Dockerfile.dev', 'Dockerfile', '120000'),
      file('.github/workflows/shared.yml', '../../ci/shared.yml', '120000'),
      file('tools/setup/action.yml', '../../action.yml', '120000')
    ]

    const { files } = await read()

    assert.deepEqual(Object.fromEntries(files), contents(regular))
    assert.deepEqual(readPaths(), ['Dockerfile', 'package.json'])
  })

  it('skips submodules, even when they are named like a candidate', async () => {
    const regular = [
      file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n'),
      file('.github/workflows/ci.yml', 'name: CI\n')
    ]
    tree = [
      ...regular,
      submodule('vendor/Dockerfile.tools'),
      submodule('.github/actions/shared/action.yml')
    ]

    const { files } = await read()

    assert.deepEqual(Object.fromEntries(files), contents(regular))
    assert.deepEqual(readPaths(), ['.github/workflows/ci.yml', 'package.json'])
  })

  it('asks GitHub for the default branch, and returns HEAD as the parent and HEAD^{tree} as the base tree', async () => {
    tree = [file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n')]

    const { parent, baseTree } = await read()

    assert.equal(getBranch.mock.callCount(), 1)
    const [params] = getBranch.mock.calls[0].arguments
    assert.deepEqual(
      { owner: params.owner, repo: params.repo, branch: params.branch },
      { owner: OWNER, repo: REPO, branch: BRANCH }
    )
    assert.equal(parent, HEAD)
    assert.equal(baseTree, TREE)
  })

  it("fails, asking for a checkout of the default branch, when HEAD is not the default branch's head", async () => {
    tree = [file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n')]
    branchHead = OTHER_HEAD

    await assert.rejects(read(), (error: Error) => {
      assert.match(error.message, /default branch/i)
      assert.ok(
        error.message.includes(BRANCH),
        `the message names the branch: ${error.message}`
      )
      // Both causes, and a recovery that works when the branch moved.
      assert.match(error.message, /checked out another ref/)
      assert.match(error.message, /moved after this run started/)
      assert.match(error.message, /start a new run rather than re-running/)
      return true
    })
  })

  it("fails, naming the git command, the checkout and git's stderr, when git exits nonzero", async () => {
    failing = {
      exitCode: 128,
      stdout: '',
      stderr:
        'fatal: not a git repository (or any of the parent directories): .git\n'
    }

    await assert.rejects(read(), (error: Error) => {
      assert.match(error.message, /\bgit rev-parse HEAD\b/)
      assert.ok(
        error.message.includes(CHECKOUT),
        `names the checkout: ${error.message}`
      )
      assert.match(error.message, /fatal: not a git repository/)
      return true
    })
  })

  it("returns each file's mode, so that an executable file stays executable", async () => {
    tree = [
      file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n'),
      file('docker/build.Dockerfile', 'ARG PNPM_VERSION=11.5.1\n', '100755')
    ]

    const { modes } = await read()

    assert.deepEqual(Object.fromEntries(modes), {
      'package.json': '100644',
      'docker/build.Dockerfile': '100755'
    })
  })

  it('leaves out, with a warning naming it, a file whose bytes are not UTF-8', async () => {
    const utf8 = file('package.json', '{ "packageManager": "pnpm@12.8.1" }\n')
    tree = [
      utf8,
      file(
        'Dockerfile',
        Buffer.concat([
          Buffer.from('# Maintainer: Ren'),
          Buffer.from([0xe9]),
          Buffer.from('\nARG PNPM_VERSION=11.5.1\n')
        ])
      )
    ]

    const { files } = await read()

    assert.deepEqual(Object.fromEntries(files), contents([utf8]))
    assert.ok(
      warn.mock.calls.some(call => call.arguments[0].includes('Dockerfile')),
      'a warning names Dockerfile'
    )
  })

  it("keeps a UTF-8 file's text whole, a byte-order mark and non-ASCII characters included", async () => {
    const dockerfile = file(
      'Dockerfile',
      '\uFEFF# Maintainer: René\nARG PNPM_VERSION=11.5.1\n'
    )
    tree = [dockerfile]

    const { files } = await read()

    assert.equal(files.get('Dockerfile'), dockerfile.content)
  })
})
