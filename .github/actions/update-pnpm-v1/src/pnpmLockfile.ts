import { getExecOutput } from '@actions/exec'
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import semver from 'semver'
import { lockfileDocuments } from './lockfileGuard'

export interface PnpmLockfileOptions {
  /** The caller's checkout, where pnpm B runs. */
  cwd: string
  /** B: the pnpm version the action moves the repository to. */
  version: string
  /** The root package.json to write before pnpm B runs, with `packageManager` at B. */
  packageJson: string
  /** The committed pnpm-lock.yaml, to write before pnpm B runs. */
  lockfile: string
}

/** Re-resolves the lockfile without installing, and without running repository code. */
const LOCKFILE_ONLY_INSTALL = [
  'install',
  '--lockfile-only',
  '--no-frozen-lockfile',
  '--trust-lockfile',
  '--ignore-scripts',
  '--ignore-pnpmfile'
]

/**
 * Checks that the lockfile installs as it stands, writing nothing and
 * running no repository code. This and LOCKFILE_ONLY_INSTALL run only for
 * pnpm 12 and later: pnpm before 11.3.0 rejects `--trust-lockfile` as an
 * unknown option.
 */
const FROZEN_CHECK = [
  'install',
  '--frozen-lockfile',
  '--lockfile-only',
  '--trust-lockfile',
  '--ignore-scripts',
  '--ignore-pnpmfile'
]

/**
 * The first pnpm major that records itself in pnpm-lock.yaml's
 * `packageManagerDependencies`, and whose frozen install fails without that
 * entry.
 */
const RECORDING_MAJOR = 12

/**
 * Variables no npm or pnpm call gets, besides every `INPUT_*` and the
 * runner's `ACTIONS_*`: the tokens, so that npm and pnpm cannot pick them up
 * by accident, the four that turn off pnpm's switch to the version
 * package.json pins, and the two pmOnFail ones, which can keep pnpm 12 from
 * recording that version in pnpm-lock.yaml. Code that npm or pnpm runs as the
 * same user can still read this process's environment.
 */
const REMOVED_VARIABLES = new Set([
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'npm_config_manage_package_manager_versions',
  'NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS',
  'pnpm_config_manage_package_manager_versions',
  'PNPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS',
  'pnpm_config_pm_on_fail',
  'PNPM_CONFIG_PM_ON_FAIL'
])

/** Why pnpm 12 can leave its packageManagerDependencies entry behind, and what to do. */
const NOT_RECORDING_HINT =
  "Check whether the repository's pnpm-workspace.yaml sets pmOnFail, or its package.json sets devEngines.packageManager.onFail, to ignore, " +
  'either of which keeps pnpm from recording its version in pnpm-lock.yaml, or bump pnpm by hand.'

/** This process's env, without the variables no npm or pnpm call gets. */
function childEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !REMOVED_VARIABLES.has(entry[0]) &&
        !entry[0].startsWith('INPUT_') &&
        !entry[0].startsWith('ACTIONS_')
    )
  )
}

/** The pnpm version pnpm-lock.yaml's `packageManagerDependencies` entry names. */
export function lockfilePnpm(lockfile: string): string | undefined {
  const { env } = lockfileDocuments(lockfile) as {
    env: {
      importers?: Record<
        string,
        { packageManagerDependencies?: { pnpm?: { version?: string } } }
      >
    }
  }
  return env.importers?.['.']?.packageManagerDependencies?.pnpm?.version
}

/** Runs pnpm with minimumReleaseAge off, and returns its stdout. */
async function runPnpm(
  binary: string,
  args: string[],
  cwd: string
): Promise<string> {
  const { exitCode, stdout, stderr } = await getExecOutput(binary, args, {
    cwd,
    env: { ...childEnv(), pnpm_config_minimum_release_age: '0' },
    ignoreReturnCode: true
  })
  if (exitCode !== 0) {
    throw new Error(`pnpm ${args.join(' ')} failed:\n${stderr}`)
  }
  return stdout
}

/**
 * The prefix's package.json. npm 12 runs only the install scripts that a
 * package.json's `allowScripts` lists.
 */
const PREFIX_PACKAGE_JSON = JSON.stringify({
  private: true,
  allowScripts: { pnpm: true }
})

/**
 * Installs pnpm `version` from registry.npmjs.org into `prefix`, an empty
 * directory, and returns the path of its pnpm binary.
 */
export async function installPnpm(
  version: string,
  prefix: string
): Promise<string> {
  // pnpm 12's install script puts pnpm's binary in place of its bin, so npm
  // runs it whatever the job's npm settings.
  await writeFile(path.join(prefix, 'package.json'), PREFIX_PACKAGE_JSON)
  // npm runs in the prefix, so the checkout's .npmrc does not apply.
  const { exitCode, stderr } = await getExecOutput(
    'npm',
    [
      'install',
      '--prefix',
      prefix,
      '--ignore-scripts=false',
      '--registry=https://registry.npmjs.org/',
      `pnpm@${version}`
    ],
    { cwd: prefix, env: childEnv(), ignoreReturnCode: true }
  )
  if (exitCode !== 0) {
    throw new Error(`npm could not install pnpm ${version}:\n${stderr}`)
  }
  const binary = path.join(prefix, 'node_modules', '.bin', 'pnpm')
  // A script with no `#!` line cannot be spawned, and @actions/exec never
  // settles when a spawn fails that way, so the run would end with neither
  // an error nor its cleanup.
  const file = await open(binary)
  const { buffer } = await file
    .read(Buffer.alloc(2), 0, 2, 0)
    .finally(() => file.close())
  const head = buffer.toString('latin1')
  if (head.startsWith('#') && head !== '#!') {
    throw new Error(
      `npm did not run the install script that puts pnpm ${version}'s binary at ${binary}, ` +
        'so it is still a script with no #! line, which cannot be spawned'
    )
  }
  return binary
}

/**
 * Writes the committed pnpm-lock.yaml to the checkout, lets pnpm B write its
 * own entries there, and returns the new pnpm-lock.yaml. When B is pnpm 12
 * or later, also checks that its entry names B and that pnpm B installs from
 * the result frozen. Below pnpm 12, which never updates the entry, fails at
 * once when the committed entry names another version. Removes the pnpm B
 * it installed, however it ends.
 */
export default async function updatePnpmLockfile({
  cwd,
  version,
  packageJson,
  lockfile: committed
}: PnpmLockfileOptions): Promise<string> {
  const lockfilePath = path.join(cwd, 'pnpm-lock.yaml')
  const entry = lockfilePnpm(committed)
  const recording = semver.major(version) >= RECORDING_MAJOR
  if (!recording && entry !== undefined && entry !== version) {
    throw new Error(
      `pnpm ${version} does not update pnpm-lock.yaml's packageManagerDependencies entry, which names pnpm ${entry}, ` +
        'and pnpm 10 and 11 never make it name a new version, so no pull request was opened or updated. ' +
        `Set the entry's specifier and version to ${version} in pnpm-lock.yaml by hand.`
    )
  }

  const prefix = await mkdtemp(path.join(os.tmpdir(), 'update-pnpm-'))
  try {
    const pnpm = await installPnpm(version, prefix)
    await writeFile(path.join(cwd, 'package.json'), packageJson)
    await writeFile(lockfilePath, committed)
    // pnpm B records its own entries in pnpm-lock.yaml as this command starts.
    const printed = (await runPnpm(pnpm, ['--version'], cwd)).trim()
    if (printed !== version) {
      throw new Error(
        `pnpm ${version}, installed from registry.npmjs.org, printed ${printed} as its version`
      )
    }
    let lockfile = await readFile(lockfilePath, 'utf8')
    if (recording && lockfilePnpm(lockfile) !== version) {
      await runPnpm(pnpm, LOCKFILE_ONLY_INSTALL, cwd)
      lockfile = await readFile(lockfilePath, 'utf8')
      const after = lockfilePnpm(lockfile)
      if (after === undefined) {
        throw new Error(
          `pnpm-lock.yaml still has no packageManagerDependencies entry after pnpm ${version} ran pnpm ${LOCKFILE_ONLY_INSTALL.join(' ')}, so no pull request was opened or updated. ` +
            NOT_RECORDING_HINT
        )
      }
      if (after !== version) {
        throw new Error(
          `pnpm-lock.yaml's packageManagerDependencies entry names pnpm ${after}, not ${version}, after pnpm ${LOCKFILE_ONLY_INSTALL.join(' ')}, so no pull request was opened or updated. ` +
            NOT_RECORDING_HINT
        )
      }
    }
    if (recording) {
      await runPnpm(pnpm, FROZEN_CHECK, cwd).catch((error: Error) => {
        throw new Error(
          `pnpm ${version} cannot install from the pnpm-lock.yaml it leaves, so no pull request was opened or updated. ` +
            'For a new major version, `hold-major: true` keeps the repository on its current one. ' +
            error.message,
          { cause: error }
        )
      })
    }
    return lockfile
  } finally {
    await rm(prefix, { recursive: true, force: true })
  }
}
