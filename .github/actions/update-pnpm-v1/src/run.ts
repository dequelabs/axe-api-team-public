import semver from 'semver'
import chooseVersion from './chooseVersion'
import commitPrefix from './commitPrefix'
import lockfileGuard from './lockfileGuard'
import { otherHashPackageManager, unsatisfiedPnpmRange } from './packageManager'
import planPins, { currentVersion } from './pins'
import updatePnpmLockfile from './pnpmLockfile'
import publish, { readOpenPullRequest } from './publish'
import buildPullRequestText from './pullRequestText'
import getPnpmReleases, { type PnpmRelease } from './registry'
import readRepoFiles from './repoFiles'
import type { Core, GitHub } from './types'

/** What run.ts takes from the runner besides `core` and `github`. */
export interface RunEnvironment {
  /** The caller's checkout of the default branch: `GITHUB_WORKSPACE`. */
  cwd: string
  /** The clock that release ages are measured against. */
  now: Date
  /** The fetch that reads the npm registry. */
  fetch: typeof globalThis.fetch
}

/** How each pin compares with B, by semver.compare, in the run's log. */
const PIN_OUTCOMES = {
  [-1]: 'moves to',
  0: 'is already at',
  1: 'is left as it is, above'
}

/**
 * Reads and checks the inputs, chooses B, plans every pin below B, and
 * commits the plan and opens or updates the pull request with the `token`
 * input's client. Ends successfully without writing when no pin is below B,
 * or when an open pull request already proposes B or a higher version. Also
 * ends successfully without writing, with a warning, when the root
 * `packageManager` has a hash other than `+sha512`, or when the root
 * package.json declares an `engines.pnpm` or `devEngines.packageManager`
 * that B does not satisfy.
 */
export default async function run(
  core: Core,
  github: GitHub,
  { cwd, now, fetch }: RunEnvironment
): Promise<void> {
  try {
    const token = core.getInput('token', { required: true })
    const ignoreReleaseAge = core.getBooleanInput('ignore-release-age')
    const holdMajor = core.getBooleanInput('hold-major')
    core.info(
      `Inputs: ignore-release-age ${ignoreReleaseAge}, hold-major ${holdMajor}`
    )

    const { owner, repo } = github.context.repo
    const octokit = github.getOctokit(token)
    const { data: repository } = await octokit.rest.repos.get({ owner, repo })
    const base = repository.default_branch
    core.info(
      `Reading the pnpm pins of ${owner}/${repo} at the head of ${base}`
    )
    const { files, modes, parent, baseTree } = await readRepoFiles({
      cwd,
      octokit,
      owner,
      repo,
      branch: base,
      warn: core.warning
    })
    const otherHash = otherHashPackageManager(files.get('package.json') ?? '')
    if (otherHash !== null) {
      core.warning(
        `The root package.json pins ${otherHash}, whose Corepack hash is not +sha512, and the action does not yet update such a pin, so it leaves the repository as it is`
      )
      return
    }
    const current = currentVersion(files)
    if (current === null) {
      core.info('The repository has no pnpm pin, so there is nothing to bump')
      return
    }
    core.info(`The repository is on pnpm ${current}`)

    const started = performance.now()
    const releases = await getPnpmReleases(fetch)
    core.info(
      `Read ${releases.length} pnpm versions from the npm registry in ${Math.round(performance.now() - started)} ms`
    )
    const version = chooseVersion({
      releases,
      current,
      now,
      ignoreReleaseAge,
      holdMajor
    })
    if (version === null) {
      core.info(
        `No stable pnpm release qualifies (ignore-release-age: ${ignoreReleaseAge}, hold-major: ${holdMajor}), so there is nothing to bump`
      )
      return
    }
    core.info(`Chose pnpm ${version}`)

    const unsatisfied = unsatisfiedPnpmRange(
      files.get('package.json') ?? '{}',
      version
    )
    if (unsatisfied !== null) {
      core.warning(
        `The root package.json declares ${unsatisfied}, which pnpm ${version} does not satisfy, so the action leaves the repository as it is`
      )
      return
    }
    core.info(
      `Looking for an open pull request that already proposes pnpm ${version}`
    )
    if (
      (await readOpenPullRequest({ octokit, owner, repo, version })).current
    ) {
      core.info(
        `An open pull request from auto-update-pnpm already proposes pnpm ${version} or above it, so it is left unchanged`
      )
      return
    }

    const { integrity } = releases.find(
      release => release.version === version
    ) as PnpmRelease
    const plan = await planPins({
      files,
      version,
      integrity,
      updateLockfile: async packageJson => {
        core.info(
          `Letting pnpm ${version} write its own entries in pnpm-lock.yaml`
        )
        const committed = files.get('pnpm-lock.yaml') as string
        const lockfile = lockfileGuard(
          committed,
          await updatePnpmLockfile({
            cwd,
            version,
            packageJson,
            lockfile: committed
          })
        )
        core.info(
          lockfile === committed
            ? `pnpm ${version} left pnpm-lock.yaml unchanged`
            : `pnpm ${version} rewrote its own entries in pnpm-lock.yaml`
        )
        return lockfile
      }
    })
    for (const pin of plan.pins) {
      core.info(
        `${pin.path}: the ${pin.kind} pin, pnpm ${pin.version}, ${PIN_OUTCOMES[semver.compare(pin.version, version)]} ${version}`
      )
    }
    if (plan.from === null) {
      core.info(
        `Every pnpm pin is already at ${version} or above it, so there is nothing to bump`
      )
      return
    }

    const paths = [...plan.files.keys()]
    const text = buildPullRequestText({
      prefix: commitPrefix(files),
      from: plan.from,
      to: version,
      versions: releases.map(release => release.version),
      paths
    })
    core.info(`Proposing "${text.title}" for ${paths.join(', ')}`)
    const url = await publish({
      octokit,
      owner,
      repo,
      base,
      parent,
      baseTree,
      files: plan.files,
      modes,
      text,
      version,
      log: core.info
    })
    core.info(
      url === null
        ? `An open pull request from auto-update-pnpm already proposes pnpm ${version} or above it, so it is left unchanged`
        : `The pull request ${url} proposes pnpm ${version}`
    )
  } catch (error) {
    core.setFailed(`Action failed: ${(error as Error).message}`)
  }
}
