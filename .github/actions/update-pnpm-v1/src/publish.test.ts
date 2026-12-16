import { describe, it, beforeEach, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import type { getOctokit } from '@actions/github'
import publish from './publish.ts'
import {
  WORKFLOW_REFUSALS,
  WORKFLOW_REFUSAL_STATUS,
  httpError
} from './fixtures.ts'

const OWNER = 'example-org'
const REPO = 'example-repo'
/** The default branch, which is not called main here. */
const BASE = 'develop'
/** The default branch's head. */
const PARENT = '5f1c2a7d9e0b3c4d5e6f708192a3b4c5d6e7f809'
/** The default branch head's tree. */
const BASE_TREE = '8c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d'
/** What GitHub returns for the new tree and the new commit. */
const NEW_TREE = '1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e'
const NEW_COMMIT = '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b'
/** Where `auto-update-pnpm` points when an earlier, merged pull request left it behind. */
const LEFT_OVER = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c'
const PULL_REQUEST_URL = `https://github.com/${OWNER}/${REPO}/pull/42`

/** B: the version the pull request proposes. */
const VERSION = '12.27.0'
const TITLE = 'chore: bump pnpm from 12.8.1 to 12.27.0'
const TEXT = {
  title: TITLE,
  commitMessage: TITLE,
  body: 'Bumps [pnpm](https://github.com/pnpm/pnpm) from 12.8.1 to 12.27.0.\n'
}

/** The plan's files: one of each kind of pin file, at B. */
const FILES: ReadonlyMap<string, string> = new Map([
  ['package.json', '{\n  "packageManager": "pnpm@12.27.0"\n}\n'],
  ['docker/api.Dockerfile', 'FROM node:24-slim\nARG PNPM_VERSION=12.27.0\n'],
  [
    '.github/workflows/format.yml',
    `jobs:
  format:
    runs-on: ubuntu-latest
    steps:
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
        with:
          version: '12.27.0'
`
  ]
])

/** The plan's files' modes: the Dockerfile is executable. */
const MODES: ReadonlyMap<string, '100644' | '100755'> = new Map([
  ['package.json', '100644'],
  ['docker/api.Dockerfile', '100755'],
  ['.github/workflows/format.yml', '100644']
])

/** publish's log. */
const log = mock.fn<(message: string) => void>()

/** The write sequence, in order, for each way the branch can stand. */
const WHEN_THE_BRANCH_IS_NEW = [
  'git.createTree',
  'git.createCommit',
  'git.getRef',
  'git.createRef',
  'pulls.create'
]
const WHEN_THE_BRANCH_IS_LEFT_OVER = [
  'git.createTree',
  'git.createCommit',
  'git.getRef',
  'git.updateRef',
  'pulls.create'
]

/** The calls that would change the repository or its pull requests. */
const WRITES = [
  'git.createTree',
  'git.createCommit',
  'git.createRef',
  'git.updateRef',
  'pulls.create',
  'pulls.update'
]

type Params = Record<string, unknown>

interface ApiCall {
  method: string
  params: Params
  /** Whether the ref write had resolved when this call was made. */
  afterRefWrite: boolean
}

/** Every call the action made to GitHub, in order. */
let calls: ApiCall[]
/** Whether `auto-update-pnpm` exists, left over from a merged pull request. */
let branchExists: boolean
/** Whether a ref write has resolved. */
let refWritten: boolean
/** The open pull requests from `example-org:auto-update-pnpm`. */
let openPullRequests: ReturnType<typeof openPullRequest>[]

/** The open pull request whose head is `auto-update-pnpm`, as GitHub lists it. */
const openPullRequest = (number: number, title: string) => ({
  number,
  title,
  state: 'open',
  html_url: `https://github.com/${OWNER}/${REPO}/pull/${number}`,
  head: { ref: 'auto-update-pnpm', label: `${OWNER}:auto-update-pnpm` },
  base: { ref: BASE }
})

/** The error Octokit throws when GitHub answers 404. */
const notFound = () =>
  Object.assign(new Error('Not Found'), { name: 'HttpError', status: 404 })

/** A stubbed GitHub endpoint that records its call and answers with `respond`. */
const endpoint =
  (method: string, respond: (params: Params) => unknown) =>
  async (params: Params) => {
    calls.push({ method, params, afterRefWrite: refWritten })
    return respond(params)
  }

/** A stubbed ref write that resolves only after a delay. */
const refWrite = (method: string) => async (params: Params) => {
  calls.push({ method, params, afterRefWrite: refWritten })
  await new Promise(resolve => setTimeout(resolve, 20))
  refWritten = true
  return {
    data: {
      ref: 'refs/heads/auto-update-pnpm',
      object: { sha: params.sha, type: 'commit' }
    }
  }
}

const octokit = {
  rest: {
    git: {
      createTree: endpoint('git.createTree', () => ({
        data: { sha: NEW_TREE }
      })),
      createCommit: endpoint('git.createCommit', () => ({
        data: { sha: NEW_COMMIT }
      })),
      getRef: endpoint('git.getRef', () => {
        if (!branchExists) {
          throw notFound()
        }
        return {
          data: {
            ref: 'refs/heads/auto-update-pnpm',
            object: { sha: LEFT_OVER, type: 'commit' }
          }
        }
      }),
      createRef: refWrite('git.createRef'),
      updateRef: refWrite('git.updateRef')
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
        data: { number: 42, html_url: PULL_REQUEST_URL }
      })),
      update: endpoint('pulls.update', ({ pull_number }) => ({
        data: {
          number: pull_number,
          html_url: `https://github.com/${OWNER}/${REPO}/pull/${pull_number}`
        }
      }))
    }
  }
} as unknown as ReturnType<typeof getOctokit>

const publishPlan = (client = octokit) =>
  publish({
    octokit: client,
    owner: OWNER,
    repo: REPO,
    base: BASE,
    parent: PARENT,
    baseTree: BASE_TREE,
    files: FILES,
    modes: MODES,
    text: TEXT,
    version: VERSION,
    log
  })

const callsTo = (method: string) => calls.filter(call => call.method === method)

/** The calls among `sequence`'s methods, in the order they were made. */
const sequenceOf = (sequence: string[]) =>
  calls.map(call => call.method).filter(method => sequence.includes(method))

describe('publish', () => {
  beforeEach(() => {
    calls = []
    branchExists = false
    refWritten = false
    openPullRequests = []
  })

  it("commits only the plan's files, in one tree on the base tree, with the default branch's head as parent and the title as message", async () => {
    await publishPlan()

    const trees = callsTo('git.createTree')
    assert.equal(trees.length, 1, 'createTree calls')
    const { base_tree, tree } = trees[0].params as {
      base_tree: string
      tree: { path: string; type: string; content: string }[]
    }
    assert.equal(base_tree, BASE_TREE)
    assert.deepEqual(
      tree.map(entry => entry.path).sort(),
      [...FILES.keys()].sort(),
      "the tree holds exactly the plan's paths"
    )
    for (const entry of tree) {
      assert.equal(entry.type, 'blob', `${entry.path} is a blob`)
      assert.equal(entry.content, FILES.get(entry.path), entry.path)
    }

    const commits = callsTo('git.createCommit')
    assert.equal(commits.length, 1, 'createCommit calls')
    assert.deepEqual(commits[0].params.parents, [PARENT])
    assert.equal(commits[0].params.tree, NEW_TREE)
    assert.equal(commits[0].params.message, TITLE)

    for (const { method, params } of calls) {
      assert.deepEqual(
        { owner: params.owner, repo: params.repo },
        { owner: OWNER, repo: REPO },
        `${method} is for ${OWNER}/${REPO}`
      )
    }
  })

  it('commits each file with its mode, so that an executable file stays executable', async () => {
    await publishPlan()

    const [{ params }] = callsTo('git.createTree')
    const tree = params.tree as { path: string; mode: string }[]
    assert.deepEqual(
      Object.fromEntries(tree.map(entry => [entry.path, entry.mode])),
      Object.fromEntries(MODES)
    )
  })

  it('looks up heads/auto-update-pnpm, then creates refs/heads/auto-update-pnpm at the new commit when getRef returns 404', async () => {
    await publishPlan()

    assert.deepEqual(sequenceOf(WHEN_THE_BRANCH_IS_NEW), WHEN_THE_BRANCH_IS_NEW)
    const [getRef] = callsTo('git.getRef')
    assert.equal(getRef.params.ref, 'heads/auto-update-pnpm')
    const created = callsTo('git.createRef')
    assert.equal(created.length, 1, 'createRef calls')
    assert.equal(created[0].params.ref, 'refs/heads/auto-update-pnpm')
    assert.equal(created[0].params.sha, NEW_COMMIT)
    assert.equal(callsTo('git.updateRef').length, 0, 'updateRef calls')
  })

  it('force-moves heads/auto-update-pnpm to the new commit, and never calls createRef, when an earlier merged pull request left the branch behind', async () => {
    branchExists = true

    await publishPlan()

    assert.deepEqual(
      sequenceOf(WHEN_THE_BRANCH_IS_LEFT_OVER),
      WHEN_THE_BRANCH_IS_LEFT_OVER
    )
    const [getRef] = callsTo('git.getRef')
    assert.equal(getRef.params.ref, 'heads/auto-update-pnpm')
    const updated = callsTo('git.updateRef')
    assert.equal(updated.length, 1, 'updateRef calls')
    assert.equal(updated[0].params.ref, 'heads/auto-update-pnpm')
    assert.equal(updated[0].params.sha, NEW_COMMIT)
    assert.equal(updated[0].params.force, true)
    assert.equal(callsTo('git.createRef').length, 0, 'createRef calls')
  })

  for (const [when, exists] of [
    ['the branch is new', false],
    ['the branch is left over', true]
  ] as const) {
    it(`opens the pull request exactly once, from auto-update-pnpm into the default branch, after the ref write resolves, when ${when}`, async () => {
      branchExists = exists

      const url = await publishPlan()

      const created = callsTo('pulls.create')
      assert.equal(created.length, 1, 'pulls.create calls')
      const { params, afterRefWrite } = created[0]
      assert.equal(
        afterRefWrite,
        true,
        'pulls.create was called before the ref write resolved'
      )
      assert.deepEqual(
        {
          owner: params.owner,
          repo: params.repo,
          head: params.head,
          base: params.base,
          title: params.title,
          body: params.body
        },
        {
          owner: OWNER,
          repo: REPO,
          head: 'auto-update-pnpm',
          base: BASE,
          title: TITLE,
          body: TEXT.body
        }
      )
      assert.equal(url, PULL_REQUEST_URL)
    })
  }

  it("fails with GitHub's error, writing no ref and opening no pull request, when getRef fails with something other than 404", async () => {
    const serverError = Object.assign(new Error('Server Error'), {
      name: 'HttpError',
      status: 500
    })
    const failing = {
      rest: {
        ...octokit.rest,
        git: {
          ...octokit.rest.git,
          getRef: endpoint('git.getRef', () => {
            throw serverError
          })
        }
      }
    } as unknown as ReturnType<typeof getOctokit>

    await assert.rejects(
      publish({
        octokit: failing,
        owner: OWNER,
        repo: REPO,
        base: BASE,
        parent: PARENT,
        baseTree: BASE_TREE,
        files: FILES,
        modes: MODES,
        text: TEXT,
        version: VERSION,
        log
      }),
      serverError
    )

    assert.deepEqual(sequenceOf([...WRITES, 'git.getRef']), [
      'git.createTree',
      'git.createCommit',
      'git.getRef'
    ])
  })

  it("fails with GitHub's error, opening no pull request, when createRef fails and no open pull request proposes B or a higher version", async () => {
    // getRef answered 404, but the branch exists by the time createRef runs,
    // and no pull request from it is open yet.
    const referenceExists = Object.assign(
      new Error('Reference already exists'),
      { name: 'HttpError', status: 422 }
    )
    const failing = {
      rest: {
        ...octokit.rest,
        git: {
          ...octokit.rest.git,
          createRef: endpoint('git.createRef', () => {
            throw referenceExists
          })
        }
      }
    } as unknown as ReturnType<typeof getOctokit>

    await assert.rejects(
      publish({
        octokit: failing,
        owner: OWNER,
        repo: REPO,
        base: BASE,
        parent: PARENT,
        baseTree: BASE_TREE,
        files: FILES,
        modes: MODES,
        text: TEXT,
        version: VERSION,
        log
      }),
      referenceExists
    )

    assert.deepEqual(sequenceOf(WRITES), [
      'git.createTree',
      'git.createCommit',
      'git.createRef'
    ])
  })
})

describe('publish, with a pull request from auto-update-pnpm already open', () => {
  beforeEach(() => {
    calls = []
    // The open pull request's head branch.
    branchExists = true
    refWritten = false
    openPullRequests = []
  })

  it('looks up the open pull requests from example-org:auto-update-pnpm before it writes anything', async () => {
    branchExists = false

    await publishPlan()

    const lookups = callsTo('pulls.list')
    assert.ok(lookups.length > 0, 'pulls.list was not called')
    const { params } = lookups[0]
    assert.equal(params.owner, OWNER)
    assert.equal(params.repo, REPO)
    assert.equal(params.head, `${OWNER}:auto-update-pnpm`)
    assert.ok(
      params.state === undefined || params.state === 'open',
      `state: ${String(params.state)}`
    )
    const methods = calls.map(call => call.method)
    assert.ok(
      methods.indexOf('pulls.list') < methods.indexOf('git.createTree'),
      `the lookup comes before the first write: ${methods.join(', ')}`
    )
  })

  for (const proposes of ['12.26.0', '12.9.0']) {
    it(`force-moves the branch and updates the open pull request in place, opening none, when its title proposes an older version, ${proposes}`, async () => {
      openPullRequests = [
        openPullRequest(7, `chore: bump pnpm from 12.8.1 to ${proposes}`)
      ]

      const url = await publishPlan()

      assertUpdatedInPlace()
      assert.equal(url, `https://github.com/${OWNER}/${REPO}/pull/7`)
    })
  }

  it('counts an open pull request whose title names no version as older, and updates it in place', async () => {
    openPullRequests = [openPullRequest(7, 'Update pnpm')]

    const url = await publishPlan()

    assertUpdatedInPlace()
    assert.equal(url, `https://github.com/${OWNER}/${REPO}/pull/7`)
  })

  for (const title of [
    'chore: bump pnpm from 12.8.1 to 12.27.0',
    'chore: bump pnpm from 12.8.1 to 12.29.0',
    'feat(deps): bump pnpm from 11.5.1 to 12.29.0'
  ]) {
    it(`writes nothing, leaving the open pull request unchanged, when B is ${VERSION} and its title is \`${title}\``, async () => {
      openPullRequests = [openPullRequest(7, title)]

      const url = await publishPlan()

      assert.deepEqual(sequenceOf(WRITES), [], 'writes to GitHub')
      assert.equal(url, null)
    })
  }
})

/** The workflow file in the plan. */
const WORKFLOW = '.github/workflows/format.yml'

/**
 * Each write call GitHub can refuse, with its documentation link, and how
 * the branch and the pull request stand so that publish reaches that call
 * and would open (`pulls.create`) or update (`pulls.update`) one after it.
 */
const WRITE_CALLS = [
  {
    method: 'createTree',
    documentation: 'https://docs.github.com/rest/git/trees#create-a-tree',
    branchExists: false,
    openTitle: null
  },
  {
    method: 'createCommit',
    documentation: 'https://docs.github.com/rest/git/commits#create-a-commit',
    branchExists: false,
    openTitle: null
  },
  {
    method: 'createRef',
    documentation: 'https://docs.github.com/rest/git/refs#create-a-reference',
    branchExists: false,
    openTitle: null
  },
  {
    method: 'updateRef',
    documentation: 'https://docs.github.com/rest/git/refs#update-a-reference',
    branchExists: true,
    openTitle: 'chore: bump pnpm from 12.8.1 to 12.26.0'
  }
] as const

/** The stubbed client, with `git[method]` recording its call and rejecting with `error`. */
const failingAt = (method: string, error: Error) =>
  ({
    rest: {
      ...octokit.rest,
      git: {
        ...octokit.rest.git,
        [method]: endpoint(`git.${method}`, () => {
          throw error
        })
      }
    }
  }) as unknown as ReturnType<typeof getOctokit>

/** The error `promise` rejects with. Fails when it resolves. */
async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  return assert.fail('publish resolved, but GitHub refused a write')
}

describe(`publish, when a write fails and the plan changes ${WORKFLOW}`, () => {
  beforeEach(() => {
    calls = []
    refWritten = false
    assert.ok(FILES.has(WORKFLOW), `the plan changes ${WORKFLOW}`)
  })

  for (const {
    method,
    documentation,
    branchExists: exists,
    openTitle
  } of WRITE_CALLS) {
    const stand = () => {
      branchExists = exists
      openPullRequests =
        openTitle === null ? [] : [openPullRequest(7, openTitle)]
    }

    for (const [token, refusal] of Object.entries(WORKFLOW_REFUSALS)) {
      it(`fails naming ${WORKFLOW}, saying to pass a token that can change workflows and quoting GitHub's message, and opens or updates no pull request, when GitHub refuses ${method} for a ${token}`, async () => {
        stand()

        const error = await rejection(
          publishPlan(
            failingAt(
              method,
              httpError(WORKFLOW_REFUSAL_STATUS, refusal, documentation)
            )
          )
        )

        assert.equal(callsTo(`git.${method}`).length, 1, `${method} calls`)
        assertNoPullRequestCall()
        assertWorkflowPermissionMessage(error.message, refusal)
      })
    }

    it(`fails with GitHub's message only, and opens or updates no pull request, when ${method} fails with a 500`, async () => {
      stand()
      const serverError = httpError(500, 'Server Error', documentation)

      const error = await rejection(publishPlan(failingAt(method, serverError)))

      assert.equal(callsTo(`git.${method}`).length, 1, `${method} calls`)
      assertNoPullRequestCall()
      assert.equal(error.message, serverError.message)
    })
  }

  it("fails with GitHub's message only, and updates no pull request, when branch protection refuses updateRef with a 422", async () => {
    branchExists = true
    openPullRequests = [
      openPullRequest(7, 'chore: bump pnpm from 12.8.1 to 12.26.0')
    ]
    const protectedBranch = httpError(
      422,
      'Protected branch update failed for refs/heads/auto-update-pnpm.',
      'https://docs.github.com/rest/git/refs#update-a-reference'
    )

    const error = await rejection(
      publishPlan(failingAt('updateRef', protectedBranch))
    )

    assert.equal(callsTo('git.updateRef').length, 1, 'updateRef calls')
    assertNoPullRequestCall()
    assert.equal(error.message, protectedBranch.message)
  })

  it("fails with GitHub's message only, and opens no pull request, when GitHub refuses a workflow change but the plan changes no file under .github/workflows/", async () => {
    branchExists = false
    openPullRequests = []
    const files = new Map(
      [...FILES].filter(([path]) => !path.startsWith('.github/workflows/'))
    )
    const refusal = httpError(
      WORKFLOW_REFUSAL_STATUS,
      WORKFLOW_REFUSALS['GitHub App token'],
      'https://docs.github.com/rest/git/trees#create-a-tree'
    )

    const error = await rejection(
      publish({
        octokit: failingAt('createTree', refusal),
        owner: OWNER,
        repo: REPO,
        base: BASE,
        parent: PARENT,
        baseTree: BASE_TREE,
        files,
        modes: MODES,
        text: TEXT,
        version: VERSION,
        log
      })
    )

    assert.equal(callsTo('git.createTree').length, 1, 'createTree calls')
    assertNoPullRequestCall()
    assert.equal(error.message, refusal.message)
  })
})

function assertNoPullRequestCall() {
  assert.equal(callsTo('pulls.create').length, 0, 'pulls.create calls')
  assert.equal(callsTo('pulls.update').length, 0, 'pulls.update calls')
}

/**
 * Asserts that `message` quotes GitHub's `refusal`, and that, besides that
 * quote, it names the workflow file and says to pass a token that can change
 * workflows: an App token with `workflows: write` or a fine-grained PAT with
 * Workflows set to read and write, before a classic PAT with `workflow` and
 * `repo` scope.
 */
function assertWorkflowPermissionMessage(message: string, refusal: string) {
  assert.ok(message.includes(refusal), `quotes GitHub's message:\n${message}`)
  const own = message.split(refusal).join('')
  assert.ok(
    own.includes(WORKFLOW),
    `names ${WORKFLOW} besides GitHub's message:\n${message}`
  )
  for (const [what, pattern] of [
    ['a token', /\btoken\b/i],
    ['a personal access token', /\b(PAT|personal access token)\b/i],
    ['`workflow` scope', /\bworkflow`? scope\b/],
    ['a GitHub App token', /\bApp\b/],
    ['`workflows: write`', /\bworkflows: write\b/],
    ['a fine-grained PAT', /\bfine-grained (PAT|personal access token)\b/],
    ['Workflows set to read and write', /\bWorkflows set to read and write\b/],
    ["a classic PAT's `repo` scope", /`repo`/]
  ] as const) {
    assert.match(
      own,
      pattern,
      `says to pass ${what}, besides GitHub's message:\n${message}`
    )
  }
  const classic = own.search(/\bworkflow`? scope\b/)
  for (const narrow of [
    /\bApp\b/,
    /\bfine-grained (PAT|personal access token)\b/
  ]) {
    assert.ok(
      own.search(narrow) < classic,
      `names ${narrow} before a classic PAT's \`workflow\` scope:\n${message}`
    )
  }
}

/**
 * Asserts that publish committed the plan, force-moved `auto-update-pnpm` to
 * the commit, and then, after that resolved, gave open pull request #7 the
 * new title and body, opening no pull request.
 */
function assertUpdatedInPlace() {
  assert.equal(callsTo('pulls.create').length, 0, 'pulls.create calls')
  const updates = callsTo('pulls.update')
  assert.equal(updates.length, 1, 'pulls.update calls')
  const { params, afterRefWrite } = updates[0]
  assert.equal(
    afterRefWrite,
    true,
    'pulls.update was called before the ref write resolved'
  )
  assert.deepEqual(
    {
      owner: params.owner,
      repo: params.repo,
      pull_number: params.pull_number,
      title: params.title,
      body: params.body
    },
    {
      owner: OWNER,
      repo: REPO,
      pull_number: 7,
      title: TITLE,
      body: TEXT.body
    }
  )

  const commits = callsTo('git.createCommit')
  assert.equal(commits.length, 1, 'createCommit calls')
  assert.equal(commits[0].params.message, TITLE)
  const moved = callsTo('git.updateRef')
  assert.equal(moved.length, 1, 'updateRef calls')
  assert.equal(moved[0].params.ref, 'heads/auto-update-pnpm')
  assert.equal(moved[0].params.sha, NEW_COMMIT)
  assert.equal(moved[0].params.force, true)
  assert.equal(callsTo('git.createRef').length, 0, 'createRef calls')
}
