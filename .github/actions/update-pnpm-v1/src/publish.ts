import type { getOctokit } from '@actions/github'
import semver from 'semver'
import type { PullRequestText } from './pullRequestText'
import type { FileMode } from './types'

/** The pull request's head branch: one per repository. */
const BRANCH = 'auto-update-pnpm'

export interface PublishOptions {
  /** The client built from the `token` input. */
  octokit: ReturnType<typeof getOctokit>
  owner: string
  repo: string
  /** The repository's default branch: the pull request's base. */
  base: string
  /** The default branch's head: the new commit's parent. */
  parent: string
  /** The default branch head's tree, which the new commit's tree is based on. */
  baseTree: string
  /** The files the pull request changes, with their new content, by path. */
  files: ReadonlyMap<string, string>
  /** The committed mode of each file in `files`, by path. */
  modes: ReadonlyMap<string, FileMode>
  /** The pull request's title and body, and the commit's message. */
  text: PullRequestText
  /**
   * B: the version the pull request proposes. An open pull request from
   * `auto-update-pnpm` that already proposes B or a higher version is left
   * unchanged.
   */
  version: string
  /** Logs a line, such as `core.info`. */
  log: (message: string) => void
}

/**
 * Whether an open pull request's title, `<prefix> bump pnpm from <A> to <B>`,
 * proposes `version` or a higher one. A title that names no version counts
 * as proposing an older one.
 */
function proposesAtLeast(title: string, version: string): boolean {
  const proposed = semver.valid(
    /\bbump pnpm from \S+ to (\S+)$/.exec(title)?.[1]
  )
  return proposed !== null && semver.gte(proposed, version)
}

/**
 * The open pull request from `auto-update-pnpm`, if any, and whether it
 * already proposes `version` or a higher one.
 */
export async function readOpenPullRequest({
  octokit,
  owner,
  repo,
  version
}: Pick<PublishOptions, 'octokit' | 'owner' | 'repo' | 'version'>) {
  const { data } = await octokit.rest.pulls.list({
    owner,
    repo,
    head: `${owner}:${BRANCH}`,
    state: 'open'
  })
  const open = data.at(0)
  return {
    open,
    current: open !== undefined && proposesAtLeast(open.title, version)
  }
}

/** GitHub's refusal to let a token without `workflows` permission or `workflow` scope change a workflow. */
const WORKFLOW_REFUSAL = /\brefusing to allow .+ to create or update workflow\b/

/**
 * When `error` is GitHub's refusal to change a workflow and `files` changes
 * some under `.github/workflows/`, an error that names them, says which token
 * to pass instead and quotes GitHub. Otherwise `error` itself.
 */
function explainWorkflowRefusal(
  error: unknown,
  files: ReadonlyMap<string, string>
): unknown {
  const { message } = error as Error
  const workflows = [...files.keys()].filter(path =>
    path.startsWith('.github/workflows/')
  )
  if (workflows.length === 0 || !WORKFLOW_REFUSAL.test(message)) {
    return error
  }
  return new Error(
    `The token cannot change workflows, so GitHub refused to commit ${workflows.join(', ')}. ` +
      'Pass a token that can as the `token` input: a GitHub App installation token with `workflows: write`, ' +
      'or a fine-grained personal access token (PAT) for this repository with Workflows set to read and write. ' +
      'A classic PAT needs `workflow` scope plus `repo` scope, which reaches every repository its owner can, so prefer the other two. ' +
      `GitHub said: ${message}`,
    { cause: error }
  )
}

/**
 * Commits `files` as one commit on top of `parent`, points the branch
 * `auto-update-pnpm` at it (creating the branch, or force-moving one left
 * over from an earlier pull request), and then updates the open pull request
 * from that branch, or opens one into `base`. Returns that pull request's
 * URL. When an open pull request already proposes `version` or a higher one,
 * it writes nothing and returns null. When GitHub refuses a write because the
 * token cannot change a workflow in `files`, it rejects naming the workflows
 * and the token to pass, and opens or updates no pull request.
 */
export default async function publish({
  octokit,
  owner,
  repo,
  base,
  parent,
  baseTree,
  files,
  modes,
  text,
  version,
  log
}: PublishOptions): Promise<string | null> {
  const { git, pulls } = octokit.rest
  const readOpen = () => readOpenPullRequest({ octokit, owner, repo, version })

  log(`Looking for an open pull request from ${BRANCH}`)
  const { open, current } = await readOpen()
  if (current) {
    return null
  }
  log(
    open === undefined
      ? `No pull request from ${BRANCH} is open`
      : `Pull request #${open.number}, "${open.title}", is open from ${BRANCH}`
  )

  // GitHub may refuse any of these writes when the plan changes a workflow
  // and the token cannot.
  try {
    log(`Committing ${[...files.keys()].join(', ')} on top of ${parent}`)
    const { data: tree } = await git.createTree({
      owner,
      repo,
      base_tree: baseTree,
      tree: [...files].map(([path, content]) => ({
        path,
        // Every planned file was read from the checkout, with its mode.
        mode: modes.get(path) as FileMode,
        type: 'blob' as const,
        content
      }))
    })
    const { data: commit } = await git.createCommit({
      owner,
      repo,
      message: text.commitMessage,
      tree: tree.sha,
      parents: [parent]
    })

    log(`Looking up the branch ${BRANCH}`)
    const branchExists = await git
      .getRef({ owner, repo, ref: `heads/${BRANCH}` })
      .then(
        () => true,
        (error: { status?: number }) => {
          if (error.status === 404) {
            return false
          }
          throw error
        }
      )
    if (branchExists) {
      log(`Force-moving ${BRANCH} to the new commit, ${commit.sha}`)
      await git.updateRef({
        owner,
        repo,
        ref: `heads/${BRANCH}`,
        sha: commit.sha,
        force: true
      })
    } else {
      log(`Creating ${BRANCH} at the new commit, ${commit.sha}`)
      const created = await git
        .createRef({
          owner,
          repo,
          ref: `refs/heads/${BRANCH}`,
          sha: commit.sha
        })
        .then(
          () => true,
          async (error: unknown) => {
            // A concurrent run may have created the branch since getRef, and
            // opened its pull request. Leave that pull request when it already
            // proposes B or a higher version.
            log(
              `Creating ${BRANCH} failed, so looking for an open pull request again`
            )
            if ((await readOpen()).current) {
              return false
            }
            throw error
          }
        )
      if (!created) {
        return null
      }
    }
  } catch (error) {
    throw explainWorkflowRefusal(error, files)
  }

  if (open !== undefined) {
    log(`Updating pull request #${open.number} with the new title and body`)
    await pulls.update({
      owner,
      repo,
      pull_number: open.number,
      title: text.title,
      body: text.body
    })
    return open.html_url
  }
  log(`Opening a pull request from ${BRANCH} into ${base}`)
  const { data: pullRequest } = await pulls.create({
    owner,
    repo,
    head: BRANCH,
    base,
    title: text.title,
    body: text.body
  })
  return pullRequest.html_url
}
