import { getExecOutput, type ExecListeners } from '@actions/exec'
import type { getOctokit } from '@actions/github'
import { isWorkflowOrAction } from './actionSetupPins'
import { isDockerfile } from './dockerfilePins'
import type { FileMode } from './types'

export interface RepoFilesOptions {
  /** The caller's checkout of the default branch (`GITHUB_WORKSPACE`). */
  cwd: string
  /** The client built from the `token` input. */
  octokit: ReturnType<typeof getOctokit>
  owner: string
  repo: string
  /** The repository's default branch. */
  branch: string
  /** Reports a recoverable oddity, such as `core.warning`. */
  warn: (message: string) => void
}

export interface RepoFiles {
  /**
   * The committed content of every candidate file at HEAD, by path from the
   * repository root: the root package.json and pnpm-lock.yaml, Dockerfiles,
   * workflows, action.yml files and the Dependabot config. A file whose
   * bytes are not UTF-8 is left out.
   */
  files: Map<string, string>
  /** The mode of each file in `files`, by path. */
  modes: Map<string, FileMode>
  /** HEAD, the default branch's head: the new commit's parent. */
  parent: string
  /** HEAD^{tree}: the tree the new commit's tree is based on. */
  baseTree: string
}

/** The root package.json and pnpm-lock.yaml, and the Dependabot config. */
const ROOT_FILE =
  /^(?:package\.json|pnpm-lock\.yaml|\.github\/dependabot\.ya?ml)$/

/** Whether the file at `path` may hold a pin, or is the Dependabot config. */
const isCandidate = (path: string) =>
  ROOT_FILE.test(path) || isDockerfile(path) || isWorkflowOrAction(path)

/** Decodes UTF-8, failing on any other bytes and keeping a byte-order mark. */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * Runs git in the checkout and returns its stdout. Silent, so file contents
 * and the tree listing stay out of the log. Fails naming the command and
 * quoting git's stderr when git exits nonzero.
 */
async function git(
  cwd: string,
  args: string[],
  listeners?: ExecListeners
): Promise<string> {
  const { exitCode, stdout, stderr } = await getExecOutput('git', args, {
    cwd,
    silent: true,
    ignoreReturnCode: true,
    listeners
  })
  if (exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}:\n${stderr}`)
  }
  return stdout
}

/** A blob's committed bytes as text, or null when they are not UTF-8. */
async function readBlob(cwd: string, object: string): Promise<string | null> {
  const chunks: Buffer[] = []
  await git(cwd, ['cat-file', 'blob', object], {
    stdout: data => chunks.push(data)
  })
  try {
    return UTF8.decode(Buffer.concat(chunks))
  } catch {
    return null
  }
}

/**
 * Reads the candidate files' committed bytes, and their modes, from the
 * caller's checkout, after checking that HEAD is the default branch's head.
 * Skips symlinks and submodules, and, with a warning, files that are not
 * UTF-8.
 */
export default async function readRepoFiles({
  cwd,
  octokit,
  owner,
  repo,
  branch,
  warn
}: RepoFilesOptions): Promise<RepoFiles> {
  const { data } = await octokit.rest.repos.getBranch({ owner, repo, branch })
  const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim()
  if (head !== data.commit.sha) {
    throw new Error(
      `The checkout is at ${head}, not at the head of the default branch, ${branch} (${data.commit.sha}). ` +
        `Either the job checked out another ref, or ${branch} moved after this run started. ` +
        'Check out the default branch before this action runs, and start a new run rather than re-running this one.'
    )
  }
  const baseTree = (await git(cwd, ['rev-parse', `${head}^{tree}`])).trim()

  const files = new Map<string, string>()
  const modes = new Map<string, FileMode>()
  const entries = (await git(cwd, ['ls-tree', '-r', '-z', head]))
    .split('\0')
    .filter(entry => entry !== '')
  for (const entry of entries) {
    // `<mode> <type> <object>\t<path>`: with -z, git does not quote the path.
    const tab = entry.indexOf('\t')
    const [mode, type, object] = entry.slice(0, tab).split(' ')
    const path = entry.slice(tab + 1)
    // A symlink is a 120000 blob, and a submodule is a commit.
    if (type === 'blob' && mode !== '120000' && isCandidate(path)) {
      const content = await readBlob(cwd, object)
      if (content === null) {
        warn(`Leaving ${path} out, since its bytes are not UTF-8`)
      } else {
        files.set(path, content)
        modes.set(path, mode as FileMode)
      }
    }
  }
  return { files, modes, parent: head, baseTree }
}
