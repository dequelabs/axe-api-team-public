import { describe, it, beforeEach, afterEach, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  LOCKFILE_12_8_1,
  LOCKFILE_12_17_0,
  LOCKFILE_NO_ENV,
  PACKAGE_JSON_12_8_1,
  PACKAGE_JSON_12_17_0,
  PACKAGE_JSON_UNSUFFIXED,
  PACKAGE_JSON_UNSUFFIXED_12_17_0,
  lockfilePinning
} from './fixtures.ts'

type ExecOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  ignoreReturnCode?: boolean
  silent?: boolean
}
type ExecResult = { exitCode: number; stdout: string; stderr: string }
/** A stubbed command's result, and the pnpm-lock.yaml it writes in the checkout. */
type FakeResult = ExecResult & { writes?: string }

const B = '12.17.0'
const LOCKFILE_ONLY_INSTALL = [
  'install',
  '--lockfile-only',
  '--no-frozen-lockfile',
  '--trust-lockfile',
  '--ignore-scripts',
  '--ignore-pnpmfile'
]
/** Checks that pnpm B installs from the lockfile as it stands, writing and running nothing. */
const FROZEN_CHECK = [
  'install',
  '--frozen-lockfile',
  '--lockfile-only',
  '--trust-lockfile',
  '--ignore-scripts',
  '--ignore-pnpmfile'
]
const SWITCH_VARIABLES = [
  'npm_config_manage_package_manager_versions',
  'NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS',
  'pnpm_config_manage_package_manager_versions',
  'PNPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS'
]

/** The variables that keep pnpm 12 from recording itself in pnpm-lock.yaml. */
const PM_ON_FAIL_VARIABLES = [
  'pnpm_config_pm_on_fail',
  'PNPM_CONFIG_PM_ON_FAIL'
]

const ok = (stdout = ''): ExecResult => ({ exitCode: 0, stdout, stderr: '' })

/**
 * Asserts that `message` names both repository settings that keep pnpm 12
 * from recording itself in pnpm-lock.yaml: `pmOnFail` in pnpm-workspace.yaml
 * and `devEngines.packageManager.onFail` in package.json.
 */
function assertNamesOnFailSettings(message: string) {
  assert.match(message, /\bpmOnFail\b/)
  assert.match(message, /\bdevEngines\.packageManager\.onFail\b/)
}

/** The start of pnpm's binary, which pnpm 12's install script puts in place of its bin. */
const PNPM_BINARY = '\u007fELF\u0002\u0001\u0001\u0000'

/**
 * The start of the `pnpm` bin as pnpm 12 ships it: a script with no `#!`
 * line, which only its install script replaces with pnpm's binary.
 */
const PNPM_12_PLACEHOLDER = [
  "# pnpm's native binary replaces this file during installation (see",
  '# ./install.js). Until then this hands over to ./bin/pnpm.mjs, which finds the',
  '# installed binary or downloads one and spawns it.',
  ''
].join('\n')

/**
 * What the stubbed npm, pnpm B `--version`, pnpm B lockfile-only install and
 * pnpm B frozen check do, and the bin npm leaves in its prefix.
 */
let fake: {
  npm: FakeResult
  bin: string
  version: FakeResult
  install: FakeResult
  frozen: ExecResult
}
/** The checkout's package.json as pnpm B's `--version` call found it. */
let packageJsonAtVersionCall: string | undefined
/** The checkout's pnpm-lock.yaml as pnpm B's `--version` call found it. */
let lockfileAtVersionCall: string | undefined
/** The temp prefix's package.json as npm found it, or undefined for none. */
let prefixPackageJsonAtNpmCall: string | undefined

const getExecOutput = mock.fn(
  async (
    command: string,
    args: string[] = [],
    options: ExecOptions = {}
  ): Promise<ExecResult> => {
    const lockfile = path.join(options.cwd ?? process.cwd(), 'pnpm-lock.yaml')
    if (command === 'npm') {
      // npm installs pnpm B into its prefix, leaving fake.bin as its bin.
      const prefix = args[args.indexOf('--prefix') + 1]
      prefixPackageJsonAtNpmCall = await readFile(
        path.join(prefix, 'package.json'),
        'utf8'
      ).catch(() => undefined)
      const bin = path.join(prefix, 'node_modules', '.bin')
      await mkdir(bin, { recursive: true })
      await writeFile(path.join(bin, 'pnpm'), fake.bin)
      return fake.npm
    }
    if (args.includes('--version')) {
      packageJsonAtVersionCall = await readFile(
        path.join(options.cwd ?? process.cwd(), 'package.json'),
        'utf8'
      )
      lockfileAtVersionCall = await readFile(lockfile, 'utf8')
      if (fake.version.writes !== undefined) {
        await writeFile(lockfile, fake.version.writes)
      }
      return fake.version
    }
    if (args[0] === 'install' && args.includes('--frozen-lockfile')) {
      return fake.frozen
    }
    if (args[0] === 'install') {
      if (fake.install.writes !== undefined) {
        await writeFile(lockfile, fake.install.writes)
      }
      return fake.install
    }
    return { exitCode: 1, stdout: '', stderr: `unexpected ${command}` }
  }
)

mock.module('@actions/exec', { namedExports: { getExecOutput } })

const { default: updatePnpmLockfile } = await import('./pnpmLockfile.ts')

describe('updatePnpmLockfile', () => {
  let checkout: string

  function calls() {
    return getExecOutput.mock.calls.map(call => ({
      command: call.arguments[0],
      args: call.arguments[1] ?? [],
      options: call.arguments[2] ?? {}
    }))
  }

  const pnpmCalls = () => calls().filter(call => call.command !== 'npm')

  async function setUpCheckout(packageJson: string, lockfile: string) {
    await writeFile(path.join(checkout, 'package.json'), packageJson)
    await writeFile(path.join(checkout, 'pnpm-lock.yaml'), lockfile)
  }

  /** Moves the committed 12.8.1 project to B in the checkout. */
  const update = () =>
    updatePnpmLockfile({
      cwd: checkout,
      version: B,
      packageJson: PACKAGE_JSON_12_17_0,
      lockfile: LOCKFILE_12_8_1
    })

  beforeEach(async () => {
    checkout = await mkdtemp(path.join(os.tmpdir(), 'update-pnpm-checkout-'))
    await setUpCheckout(PACKAGE_JSON_12_8_1, LOCKFILE_12_8_1)
    // By default pnpm B records its own entries during its --version call.
    fake = {
      npm: ok(),
      bin: PNPM_BINARY,
      version: { ...ok(`${B}\n`), writes: LOCKFILE_12_17_0 },
      install: ok(),
      frozen: ok()
    }
    packageJsonAtVersionCall = undefined
    lockfileAtVersionCall = undefined
    prefixPackageJsonAtNpmCall = undefined
    getExecOutput.mock.resetCalls()
  })

  afterEach(async () => {
    await rm(checkout, { recursive: true, force: true })
  })

  it('installs pnpm B with npm into a temp prefix, running npm there rather than in the checkout', async () => {
    await update()

    const npm = calls().find(call => call.command === 'npm')
    assert.ok(npm, 'npm was not called')
    const prefix = npm.args[2]
    assert.deepEqual(npm.args, [
      'install',
      '--prefix',
      prefix,
      '--ignore-scripts=false',
      '--registry=https://registry.npmjs.org/',
      `pnpm@${B}`
    ])
    assert.ok(path.isAbsolute(prefix), `the prefix ${prefix} is not absolute`)
    assert.equal(npm.options.cwd, prefix)
    assert.ok(
      path.relative(checkout, prefix).startsWith('..'),
      `the prefix ${prefix} is inside the checkout`
    )
  })

  /** The temp prefix npm installed pnpm B into. */
  function npmPrefix(): string {
    const npm = calls().find(call => call.command === 'npm')
    assert.ok(npm, 'npm was not called')
    return npm.args[2]
  }

  it('removes the temp prefix holding pnpm B when it is done', async () => {
    await update()

    assert.equal(existsSync(npmPrefix()), false, 'the prefix is left behind')
  })

  it('removes the temp prefix holding pnpm B when a pnpm call fails', async () => {
    fake.version = { exitCode: 1, stdout: '', stderr: 'ERR_PNPM_X' }

    await assert.rejects(update(), /ERR_PNPM_X/)
    assert.equal(existsSync(npmPrefix()), false, 'the prefix is left behind')
  })

  it("lets npm run pnpm B's install script whatever the job's npm settings, with --ignore-scripts=false and a package.json in the prefix that allows pnpm's scripts", async () => {
    await update()

    const npm = calls().find(call => call.command === 'npm')
    assert.ok(npm, 'npm was not called')
    assert.ok(
      npm.args.includes('--ignore-scripts=false'),
      `npm ${npm.args.join(' ')}`
    )
    assert.deepEqual(JSON.parse(prefixPackageJsonAtNpmCall ?? 'null'), {
      private: true,
      allowScripts: { pnpm: true }
    })
  })

  it("fails, running no pnpm and removing the temp prefix, when npm leaves pnpm B's bin a script with no #! line, as when it skips pnpm's install script", async () => {
    fake.bin = PNPM_12_PLACEHOLDER

    await assert.rejects(update(), /install script/)
    assert.deepEqual(pnpmCalls(), [])
    assert.equal(existsSync(npmPrefix()), false, 'the prefix is left behind')
  })

  it('runs pnpm B when its bin is a script with a #! line, as pnpm 10 and 11 ship it', async () => {
    fake.bin = '#!/usr/bin/env node\n'

    await update()

    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], FROZEN_CHECK]
    )
  })

  it("fails with npm's stderr when npm exits nonzero, and runs no pnpm", async () => {
    fake.npm = {
      exitCode: 1,
      stdout: '',
      stderr:
        'npm error 404 Not Found - GET https://registry.npmjs.org/pnpm/-/pnpm-12.17.0.tgz'
    }

    await assert.rejects(update(), /npm error 404 Not Found/)
    assert.deepEqual(pnpmCalls(), [])
  })

  it("writes the new package.json, then runs that pnpm B's --version in the checkout", async () => {
    await update()

    const npm = calls().find(call => call.command === 'npm')
    assert.ok(npm, 'npm was not called')
    const prefix = npm.args[2]
    const version = pnpmCalls().find(call => call.args.includes('--version'))
    assert.ok(version, "pnpm B's --version was not run")
    assert.deepEqual(version.args, ['--version'])
    assert.ok(
      version.command.startsWith(prefix + path.sep),
      `ran ${version.command}, not the pnpm that npm installed in ${prefix}`
    )
    assert.equal(version.options.cwd, checkout)
    assert.equal(packageJsonAtVersionCall, PACKAGE_JSON_12_17_0)
  })

  it('fails, naming both versions, when pnpm B --version prints another version', async () => {
    fake.version = ok('12.8.1\n')

    await assert.rejects(update(), (error: Error) => {
      assert.match(error.message, /12\.17\.0/)
      assert.match(error.message, /12\.8\.1/)
      return true
    })
  })

  it('returns the lockfile pnpm B wrote, with no lockfile-only install, when the version call recorded B', async () => {
    const lockfile = await update()

    assert.equal(lockfile, LOCKFILE_12_17_0)
    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], FROZEN_CHECK]
    )
  })

  it('then checks, in the checkout and with that pnpm B, that pnpm B installs from the lockfile frozen', async () => {
    await update()

    const [version, frozen] = pnpmCalls()
    assert.deepEqual(frozen?.args, FROZEN_CHECK)
    assert.equal(frozen.command, version.command)
    assert.equal(frozen.options.cwd, checkout)
  })

  it('fails, quoting pnpm and saying no pull request was opened, when pnpm B cannot install from the lockfile it leaves', async () => {
    fake.frozen = {
      exitCode: 1,
      stdout: '',
      stderr:
        'ERR_PNPM_BROKEN_LOCKFILE The lockfileVersion of 6.0 is incompatible'
    }

    await assert.rejects(update(), (error: Error) => {
      assert.match(error.message, /ERR_PNPM_BROKEN_LOCKFILE/)
      assert.match(error.message, /\bno pull request\b/i)
      return true
    })
  })

  it('runs the lockfile-only install when the packageManagerDependencies entry still does not name B', async () => {
    fake.version = ok(`${B}\n`)
    fake.install = { ...ok(), writes: LOCKFILE_12_17_0 }

    const lockfile = await update()

    const [version, install] = pnpmCalls()
    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], LOCKFILE_ONLY_INSTALL, FROZEN_CHECK]
    )
    assert.equal(install.command, version.command)
    assert.equal(install.options.cwd, checkout)
    assert.equal(lockfile, LOCKFILE_12_17_0)
  })

  it('fails, naming the entry, saying no pull request was opened and to check both onFail settings, when it still does not name B after the lockfile-only install', async () => {
    fake.version = ok(`${B}\n`)
    fake.install = ok()

    await assert.rejects(update(), (error: Error) => {
      assert.match(error.message, /packageManagerDependencies/)
      assert.ok(
        error.message.includes('12.8.1'),
        `"${error.message}" names 12.8.1`
      )
      assert.match(error.message, /\bno pull request\b/i)
      assertNamesOnFailSettings(error.message)
      return true
    })
  })

  it("fails with pnpm's stderr when pnpm B --version exits nonzero", async () => {
    fake.version = {
      exitCode: 1,
      stdout: '',
      stderr:
        'ERR_PNPM_META_FETCH_FAIL GET https://registry.npmjs.org/pnpm: 503'
    }

    await assert.rejects(update(), /ERR_PNPM_META_FETCH_FAIL/)
  })

  it("fails with pnpm's stderr when the lockfile-only install exits nonzero", async () => {
    fake.version = ok(`${B}\n`)
    fake.install = {
      exitCode: 1,
      stdout: '',
      stderr: 'ERR_PNPM_OUTDATED_LOCKFILE Cannot install with "frozen-lockfile"'
    }

    await assert.rejects(update(), /ERR_PNPM_OUTDATED_LOCKFILE/)
  })

  it('returns the entry the version call added when pnpm-lock.yaml had none, with no lockfile-only install', async () => {
    await setUpCheckout(PACKAGE_JSON_UNSUFFIXED, LOCKFILE_NO_ENV)

    const lockfile = await updatePnpmLockfile({
      cwd: checkout,
      version: B,
      packageJson: PACKAGE_JSON_UNSUFFIXED_12_17_0,
      lockfile: LOCKFILE_NO_ENV
    })

    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], FROZEN_CHECK]
    )
    assert.equal(lockfile, LOCKFILE_12_17_0)
  })

  it('runs the lockfile-only install when pnpm-lock.yaml had no entry and the version call of a 12.x B added none', async () => {
    await setUpCheckout(PACKAGE_JSON_UNSUFFIXED, LOCKFILE_NO_ENV)
    fake.version = ok(`${B}\n`)
    fake.install = { ...ok(), writes: LOCKFILE_12_17_0 }

    const lockfile = await updatePnpmLockfile({
      cwd: checkout,
      version: B,
      packageJson: PACKAGE_JSON_UNSUFFIXED_12_17_0,
      lockfile: LOCKFILE_NO_ENV
    })

    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], LOCKFILE_ONLY_INSTALL, FROZEN_CHECK]
    )
    assert.equal(lockfile, LOCKFILE_12_17_0)
  })

  it('fails, saying the entry is still missing, no pull request was opened and to check both onFail settings, when pnpm-lock.yaml had no entry and a 12.x B still adds none after the lockfile-only install', async () => {
    await setUpCheckout(PACKAGE_JSON_UNSUFFIXED, LOCKFILE_NO_ENV)
    fake.version = ok(`${B}\n`)

    await assert.rejects(
      updatePnpmLockfile({
        cwd: checkout,
        version: B,
        packageJson: PACKAGE_JSON_UNSUFFIXED_12_17_0,
        lockfile: LOCKFILE_NO_ENV
      }),
      (error: Error) => {
        assert.match(error.message, /packageManagerDependencies/)
        assert.doesNotMatch(error.message, /\bundefined\b/)
        assert.match(error.message, /\bno pull request\b/i)
        // pnpm 11 removed managePackageManagerVersions.
        assertNamesOnFailSettings(error.message)
        assert.doesNotMatch(error.message, /managePackageManagerVersions/)
        return true
      }
    )
  })

  it('accepts a pnpm-lock.yaml with no entry, running only the version call, for an 11.x B', async () => {
    const hold = '11.29.0'
    await setUpCheckout(PACKAGE_JSON_UNSUFFIXED, LOCKFILE_NO_ENV)
    fake.version = ok(`${hold}\n`)
    fake.install = { ...ok(), writes: LOCKFILE_12_17_0 }

    const lockfile = await updatePnpmLockfile({
      cwd: checkout,
      version: hold,
      packageJson: PACKAGE_JSON_UNSUFFIXED.replace('11.5.1', hold),
      lockfile: LOCKFILE_NO_ENV
    })

    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version']]
    )
    assert.equal(lockfile, LOCKFILE_NO_ENV)
  })

  for (const [hold, older] of [
    ['11.29.0', '11.5.1'],
    ['10.34.10', '10.33.0']
  ]) {
    it(`accepts a committed packageManagerDependencies entry set to a ${hold} B by hand, running only the version call`, async () => {
      const committed = lockfilePinning(hold)
      await setUpCheckout(
        PACKAGE_JSON_UNSUFFIXED.replace('11.5.1', older),
        committed
      )
      fake.version = ok(`${hold}\n`)

      const lockfile = await updatePnpmLockfile({
        cwd: checkout,
        version: hold,
        packageJson: PACKAGE_JSON_UNSUFFIXED.replace('11.5.1', hold),
        lockfile: committed
      })

      assert.equal(lockfile, committed)
      assert.ok(
        calls().some(call => call.command === 'npm'),
        'npm was not called'
      )
      assert.deepEqual(
        pnpmCalls().map(call => call.args),
        [['--version']]
      )
    })
  }

  // With hold-major, B is the highest release in A's major: 11.29.0 for a
  // pnpm 11 repository, 10.34.10 for a pnpm 10 one.
  for (const [hold, older, what, writes] of [
    [
      '11.29.0',
      '11.5.1',
      'pnpm 11 leaves the entry as it is',
      lockfilePinning('11.5.1')
    ],
    ['10.34.10', '10.33.0', 'pnpm 10 removes the env document', LOCKFILE_NO_ENV]
  ]) {
    it(`fails at once, naming the entry, saying to set its specifier and version to B by hand and running no npm or pnpm, for a ${hold} B when the committed packageManagerDependencies entry names ${older}, though the checkout's lockfile has none, since ${what}`, async () => {
      const committed = lockfilePinning(older)
      // An earlier step in the job left the checkout's pnpm-lock.yaml with no
      // entry, so only the committed lockfile names the older version.
      await setUpCheckout(
        PACKAGE_JSON_UNSUFFIXED.replace('11.5.1', older),
        LOCKFILE_NO_ENV
      )
      // What real pnpm B does: it records nothing, and its lockfile-only
      // install never makes the entry name B.
      fake.version = ok(`${hold}\n`)
      fake.install = { ...ok(), writes }

      await assert.rejects(
        updatePnpmLockfile({
          cwd: checkout,
          version: hold,
          packageJson: PACKAGE_JSON_UNSUFFIXED.replace('11.5.1', hold),
          lockfile: committed
        }),
        (error: Error) => {
          assert.match(error.message, /packageManagerDependencies/)
          assert.ok(
            error.message.includes(older),
            `"${error.message}" names ${older}`
          )
          assert.match(error.message, /\bno pull request\b/i)
          assert.match(error.message, /\bby hand\b/)
          assert.match(
            error.message,
            new RegExp(
              `\\bspecifier and version to ${hold.replaceAll('.', '\\.')}\\b`
            )
          )
          return true
        }
      )
      assert.deepEqual(calls(), [])
    })
  }

  it('turns minimumReleaseAge off in the env of every pnpm call, the version call included', async () => {
    fake.version = ok(`${B}\n`)
    fake.install = { ...ok(), writes: LOCKFILE_12_17_0 }

    await update()

    const pnpm = pnpmCalls()
    assert.equal(pnpm.length, 3)
    for (const call of pnpm) {
      assert.equal(
        call.options.env?.pnpm_config_minimum_release_age,
        '0',
        `pnpm ${call.args.join(' ')} runs with minimumReleaseAge on`
      )
    }
  })

  it("removes GH_TOKEN, GITHUB_TOKEN, INPUT_*, the runner's ACTIONS_*, the four switch variables and pnpm's pmOnFail from every npm and pnpm env", async () => {
    const removed: Record<string, string> = {
      GH_TOKEN: 'gh-token',
      GITHUB_TOKEN: 'github-token',
      INPUT_TOKEN: 'pat-123',
      'INPUT_IGNORE-RELEASE-AGE': 'true',
      ACTIONS_RUNTIME_TOKEN: 'runtime-token',
      ACTIONS_RUNTIME_URL: 'https://pipelines.example/',
      ACTIONS_RESULTS_URL: 'https://results.example/',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-request-token',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example/',
      ...Object.fromEntries(SWITCH_VARIABLES.map(name => [name, 'false'])),
      ...Object.fromEntries(PM_ON_FAIL_VARIABLES.map(name => [name, 'ignore']))
    }
    const added = { ...removed, UPDATE_PNPM_TEST_KEPT: 'kept' }
    const saved = Object.fromEntries(
      Object.keys(added).map(name => [name, process.env[name]])
    )
    Object.assign(process.env, added)
    fake.version = ok(`${B}\n`)
    fake.install = { ...ok(), writes: LOCKFILE_12_17_0 }

    try {
      await update()
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) {
          delete process.env[name]
        } else {
          process.env[name] = value
        }
      }
    }

    const all = calls()
    assert.equal(
      all.length,
      4,
      'expected npm, pnpm --version, the install and the frozen check'
    )
    for (const call of all) {
      const label = `${call.command} ${call.args.join(' ')}`
      assert.ok(call.options.env, `${label} inherits the whole process env`)
      for (const name of Object.keys(removed)) {
        assert.equal(call.options.env[name], undefined, `${label} gets ${name}`)
      }
      assert.equal(
        call.options.env.UPDATE_PNPM_TEST_KEPT,
        'kept',
        `${label} lost the rest of the env`
      )
    }
  })

  it("runs pnpm B on the pnpm-lock.yaml passed in, the committed one, when an earlier step in the job changed the checkout's", async () => {
    await setUpCheckout(
      PACKAGE_JSON_12_8_1,
      `${LOCKFILE_12_8_1}# changed by an earlier step\n`
    )

    await update()

    assert.equal(lockfileAtVersionCall, LOCKFILE_12_8_1)
  })

  it('runs pnpm B and returns the lockfile even when the checkout already names B, as after an earlier run in the same checkout', async () => {
    await setUpCheckout(PACKAGE_JSON_12_17_0, LOCKFILE_12_17_0)

    assert.equal(await update(), LOCKFILE_12_17_0)
    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], FROZEN_CHECK]
    )
  })

  it('runs pnpm B when packageManager is at B but the lockfile entry is below B', async () => {
    await setUpCheckout(PACKAGE_JSON_12_17_0, LOCKFILE_12_8_1)

    assert.equal(await update(), LOCKFILE_12_17_0)
    assert.deepEqual(
      pnpmCalls().map(call => call.args),
      [['--version'], FROZEN_CHECK]
    )
  })
})
