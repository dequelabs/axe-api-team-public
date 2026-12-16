// Runs real npm and pnpm against the live npm registry: pnpmLockfile.ts
// installs pnpm B, and pnpm B's own frozen install checks the result.
import { describe, it, after, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import semver from 'semver'
import { parseAllDocuments } from 'yaml'
import * as exec from '@actions/exec'
import {
  PNPM_8_PROJECT,
  PNPM_10_CONFIG_PROJECT,
  PNPM_10_PROJECT,
  PNPM_11_PROJECT,
  PNPM_12_PROJECT,
  type ProjectFixture
} from './fixtures.ts'

/** B: a stable pnpm 12.x release, published 2026-10-30. */
const B = '12.17.0'
/** Ten years in minutes, longer than B's release age. */
const MINIMUM_RELEASE_AGE_LONGER_THAN_B = 10 * 365 * 24 * 60
const REGISTRY = 'https://registry.npmjs.org'
const SWITCH_VARIABLES = [
  'npm_config_manage_package_manager_versions',
  'NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS',
  'pnpm_config_manage_package_manager_versions',
  'PNPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS',
  'pnpm_config_pm_on_fail',
  'PNPM_CONFIG_PM_ON_FAIL'
]
const FROZEN_INSTALL = ['install', '--frozen-lockfile', '--ignore-scripts']
const TIMEOUT = 3 * 60_000

// The action's npm and pnpm calls run for real; the spy only records them.
const realGetExecOutput = exec.getExecOutput
const getExecOutput = mock.fn(realGetExecOutput)
mock.module('@actions/exec', {
  namedExports: { ...exec, getExecOutput }
})

const { default: updatePnpmLockfile, installPnpm } =
  await import('./pnpmLockfile.ts')
const { rewritePackageManager } = await import('./packageManager.ts')
const { default: lockfileGuard } = await import('./lockfileGuard.ts')

type Manifest = {
  dist: { integrity: string }
  optionalDependencies?: Record<string, string>
}
type LockfileDocument = {
  importers?: Record<
    string,
    { packageManagerDependencies?: Record<string, unknown> }
  >
  packages?: Record<string, { resolution?: { integrity?: string } }>
  snapshots?: Record<string, unknown>
}

const temps: string[] = []

after(async () => {
  for (const dir of temps) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `update-pnpm-${name}-`))
  temps.push(dir)
  return dir
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

const read = (dir: string, file: string) =>
  readFile(path.join(dir, file), 'utf8')

async function projectFrom(
  fixture: ProjectFixture,
  name: string
): Promise<string> {
  const dir = await tempDir(name)
  await writeFile(path.join(dir, 'package.json'), fixture.packageJson)
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), fixture.lockfile)
  if (fixture.workspace !== undefined) {
    await writeFile(path.join(dir, 'pnpm-workspace.yaml'), fixture.workspace)
  }
  return dir
}

function pnpmVersionOf(packageJson: string): string {
  const packageManager = JSON.parse(packageJson).packageManager ?? ''
  const match = /^pnpm@([^+]+)/.exec(packageManager)
  assert.ok(match, `package.json has no pnpm packageManager: ${packageManager}`)
  return match[1]
}

/** Fails, naming both versions, unless the project starts below B. */
function assertStartsBelowB(packageJson: string): string {
  const version = pnpmVersionOf(packageJson)
  assert.ok(
    semver.lt(version, B),
    `the project starts at pnpm ${version}, which is not below B = ${B}`
  )
  return version
}

function lockfileDocuments(lockfile: string): LockfileDocument[] {
  return parseAllDocuments(lockfile).map(
    document => (document.toJS() ?? {}) as LockfileDocument
  )
}

const hasPackageManagerDependencies = (lockfile: string) =>
  lockfileDocuments(lockfile).some(
    document =>
      document.importers?.['.']?.packageManagerDependencies !== undefined
  )

function envDocument(lockfile: string): LockfileDocument {
  const env = lockfileDocuments(lockfile).find(
    document => document.importers?.['.']?.packageManagerDependencies
  )
  assert.ok(env, 'pnpm-lock.yaml has no env document')
  return env
}

/**
 * This process's env without the variables that turn pnpm's version switch,
 * or its recording of that version in pnpm-lock.yaml, off.
 */
function childEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !SWITCH_VARIABLES.includes(entry[0])
    )
  )
}

let installing: Promise<string> | undefined

/** The pnpm B binary, installed the way pnpmLockfile.ts installs it. */
async function pnpmB(): Promise<string> {
  installing ??= tempDir('pnpm-b').then(prefix => installPnpm(B, prefix))
  const binary = await installing
  assert.ok(
    await exists(binary),
    `installPnpm('${B}') returned ${JSON.stringify(binary)}, not an installed pnpm`
  )
  return binary
}

const runPnpmB = (binary: string, args: string[], cwd: string) =>
  realGetExecOutput(binary, args, {
    cwd,
    env: childEnv(),
    ignoreReturnCode: true,
    silent: true
  })

const manifests = new Map<string, Promise<Manifest>>()

function registryManifest(name: string, version: string): Promise<Manifest> {
  const url = `${REGISTRY}/${name.replace('/', '%2F')}/${version}`
  if (!manifests.has(url)) {
    manifests.set(
      url,
      fetch(url).then(response => {
        assert.equal(response.status, 200, `GET ${url}`)
        return response.json() as Promise<Manifest>
      })
    )
  }
  return manifests.get(url) as Promise<Manifest>
}

/** Moves the project in `dir` to B with the action's own functions. */
async function moveToB(dir: string) {
  const packageJson = await read(dir, 'package.json')
  const before = await read(dir, 'pnpm-lock.yaml')
  const { dist } = await registryManifest('pnpm', B)
  getExecOutput.mock.resetCalls()
  const after = await updatePnpmLockfile({
    cwd: dir,
    version: B,
    packageJson: rewritePackageManager(packageJson, B, dist.integrity),
    lockfile: before
  })
  const calls = getExecOutput.mock.calls.map(call => call.arguments[1] ?? [])
  return { before, after, calls }
}

/** package.json names B, the env document names B, the guard passes, and pnpm B prints B and installs frozen. */
async function assertMovedToB(dir: string, before: string, after: string) {
  const packageManager = JSON.parse(
    await read(dir, 'package.json')
  ).packageManager
  assert.match(
    packageManager,
    new RegExp(`^pnpm@${B.replaceAll('.', '\\.')}(\\+sha512\\.[0-9a-f]{128})?$`)
  )
  assert.equal(after, await read(dir, 'pnpm-lock.yaml'))
  assert.deepEqual(
    envDocument(after).importers?.['.']?.packageManagerDependencies?.pnpm,
    { specifier: B, version: B }
  )
  assert.equal(lockfileGuard(before, after), after)

  const binary = await pnpmB()
  const version = await runPnpmB(binary, ['--version'], dir)
  assert.equal(version.stdout.trim(), B, version.stderr)
  // The frozen install checks the lockfile the action leaves, as CI would.
  assert.equal(
    await read(dir, 'pnpm-lock.yaml'),
    after,
    "pnpm B's --version changed the lockfile the action left"
  )
  const install = await runPnpmB(binary, FROZEN_INSTALL, dir)
  assert.equal(
    install.exitCode,
    0,
    `pnpm install --frozen-lockfile failed:\n${install.stdout}\n${install.stderr}`
  )
}

describe('moving real projects to pnpm B', () => {
  it(
    "moves a 12.x project to B with B's registry entries and no lockfile-only install",
    { timeout: TIMEOUT },
    async () => {
      const original = assertStartsBelowB(PNPM_12_PROJECT.packageJson)
      const dir = await projectFrom(PNPM_12_PROJECT, 'pnpm-12')

      const { before, after, calls } = await moveToB(dir)

      await assertMovedToB(dir, before, after)
      assert.ok(
        !calls.some(args => args.includes('--no-frozen-lockfile')),
        'pnpmLockfile ran the lockfile-only install'
      )
      const env = envDocument(after)
      const packages = env.packages ?? {}
      const pnpm = await registryManifest('pnpm', B)
      assert.equal(
        packages[`pnpm@${B}`]?.resolution?.integrity,
        pnpm.dist.integrity
      )
      const exeNames = Object.keys(pnpm.optionalDependencies ?? {})
      assert.deepEqual(
        Object.keys(packages)
          .filter(key => key.startsWith('@pnpm/exe.'))
          .sort(),
        exeNames.map(name => `${name}@${B}`).sort()
      )
      for (const name of exeNames) {
        const exe = await registryManifest(name, B)
        assert.equal(
          packages[`${name}@${B}`]?.resolution?.integrity,
          exe.dist.integrity,
          `${name}@${B}`
        )
      }
      assert.deepEqual(
        [...Object.keys(packages), ...Object.keys(env.snapshots ?? {})].filter(
          key => key.endsWith(`@${original}`)
        ),
        []
      )
    }
  )

  it(
    'moves a project whose lockfile pnpm 11.x wrote, with no packageManagerDependencies, to B',
    { timeout: TIMEOUT },
    async () => {
      assertStartsBelowB(PNPM_11_PROJECT.packageJson)
      assert.equal(
        hasPackageManagerDependencies(PNPM_11_PROJECT.lockfile),
        false
      )
      const dir = await projectFrom(PNPM_11_PROJECT, 'pnpm-11')

      const { before, after } = await moveToB(dir)

      await assertMovedToB(dir, before, after)
    }
  )

  it(
    'moves a project whose lockfile pnpm 10.x wrote, with no packageManagerDependencies, to B',
    { timeout: TIMEOUT },
    async () => {
      assertStartsBelowB(PNPM_10_PROJECT.packageJson)
      assert.equal(
        hasPackageManagerDependencies(PNPM_10_PROJECT.lockfile),
        false
      )
      const dir = await projectFrom(PNPM_10_PROJECT, 'pnpm-10')

      const { before, after } = await moveToB(dir)

      await assertMovedToB(dir, before, after)
    }
  )

  // pnpm 12.17.0's own wording for each lockfile's problem, which it may wrap
  // across lines.
  for (const [what, fixture, name, problem] of [
    [
      'a project whose lockfile pnpm 8 wrote, in format 6.0',
      PNPM_8_PROJECT,
      'pnpm-8',
      /The\s+lockfileVersion\s+of\s+6\.0\s+is\s+incompatible/
    ],
    [
      'a pnpm 10 project with configDependencies',
      PNPM_10_CONFIG_PROJECT,
      'pnpm-10-config',
      /Cannot\s+update\s+configDependencies\s+with\s+"frozen-lockfile"/
    ]
  ] as const) {
    it(
      `fails, opening no pull request, rather than move ${what} to a B that cannot install from the lockfile it leaves`,
      { timeout: TIMEOUT },
      async () => {
        assertStartsBelowB(fixture.packageJson)
        const dir = await projectFrom(fixture, name)

        // The frozen check stopped the run, on the lockfile's own problem
        // rather than a store lock, network or npm failure.
        await assert.rejects(moveToB(dir), (error: Error) => {
          assert.match(
            error.message,
            /cannot install from the pnpm-lock\.yaml it leaves/
          )
          assert.match(error.message, problem)
          return true
        })
      }
    )
  }

  it(
    "still gets B's entries when pnpm-workspace.yaml sets a minimumReleaseAge longer than B's age",
    { timeout: TIMEOUT },
    async () => {
      assertStartsBelowB(PNPM_12_PROJECT.packageJson)
      const dir = await projectFrom(
        {
          ...PNPM_12_PROJECT,
          workspace: `minimumReleaseAge: ${MINIMUM_RELEASE_AGE_LONGER_THAN_B}\n`
        },
        'pnpm-12-release-age'
      )

      const { after } = await moveToB(dir)

      assert.deepEqual(
        envDocument(after).importers?.['.']?.packageManagerDependencies?.pnpm,
        { specifier: B, version: B }
      )
    }
  )

  it(
    'fails the frozen install of a 12.x project where only packageManager moved to B',
    { timeout: TIMEOUT },
    async () => {
      const dir = await projectFrom(PNPM_12_PROJECT, 'pnpm-12-control')
      const packageJson = await read(dir, 'package.json')
      assertStartsBelowB(packageJson)
      const binary = await pnpmB()
      const { dist } = await registryManifest('pnpm', B)
      await writeFile(
        path.join(dir, 'package.json'),
        rewritePackageManager(packageJson, B, dist.integrity)
      )

      const install = await runPnpmB(binary, FROZEN_INSTALL, dir)

      assert.notEqual(install.exitCode, 0)
      assert.match(
        install.stdout + install.stderr,
        /ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE/
      )
    }
  )
})

describe('installing pnpm B with real npm', () => {
  // This npm is the one the tests run with. Only npm 12 reads the prefix
  // package.json's allowScripts, so that part is checked by hand unless the
  // tests run on npm 12.
  it(
    "leaves a pnpm B that prints B when the job's npm is set to skip install scripts",
    { timeout: TIMEOUT },
    async () => {
      const prefix = await tempDir('pnpm-b-no-scripts')
      const saved = process.env.npm_config_ignore_scripts
      process.env.npm_config_ignore_scripts = 'true'
      let binary: string
      try {
        binary = await installPnpm(B, prefix)
      } finally {
        if (saved === undefined) {
          delete process.env.npm_config_ignore_scripts
        } else {
          process.env.npm_config_ignore_scripts = saved
        }
      }

      const version = await runPnpmB(binary, ['--version'], prefix)

      assert.equal(version.stdout.trim(), B, version.stderr)
    }
  )
})
