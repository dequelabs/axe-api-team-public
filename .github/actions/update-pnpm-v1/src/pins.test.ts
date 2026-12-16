import { describe, it, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import commitPrefix from './commitPrefix.ts'
import buildPullRequestText from './pullRequestText.ts'
import planPins, { currentVersion, type PinPlan } from './pins.ts'
import type { PnpmRelease } from './registry.ts'
import {
  DEPENDABOT_CONFIG,
  EVERY_KIND_FILES,
  EVERY_KIND_FILES_AT_12_17_0,
  LOCKFILE_12_8_1,
  LOCKFILE_12_17_0,
  LOCKFILE_NO_ENV,
  PACKAGE_JSON_12_17_0,
  PACKAGE_JSON_NO_PACKAGE_MANAGER,
  PACKAGE_JSON_YARN,
  PNPM_12_17_0_INTEGRITY,
  PNPM_RELEASES,
  lockfilePinning
} from './fixtures.ts'

/** A version's `dist.integrity` from the registry fixture. */
const integrityOf = (version: string) =>
  (PNPM_RELEASES.find(release => release.version === version) as PnpmRelease)
    .integrity

/** A root package.json pinned to pnpm `version`, with no hash suffix. */
const packageJson = (version: string) => `{
  "name": "example-app",
  "packageManager": "pnpm@${version}"
}
`

const argDockerfile = (version: string) =>
  `FROM node:24-slim\nARG PNPM_VERSION=${version}\n`

const npmDockerfile = (version: string) =>
  `FROM node:24-slim\nRUN npm install --global pnpm@${version} --ignore-scripts\n`

const actionSetupWorkflow = (version: string) => `name: CI
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
        with:
          version: '${version}'
`

/** A stubbed lockfile step that returns `lockfile`. */
const lockfileStep = (lockfile: string = LOCKFILE_12_17_0) =>
  mock.fn<(packageJson: string) => Promise<string>>(async () => lockfile)

/** The plan's files as an object, so a failure shows each path's content. */
const filesOf = (plan: PinPlan) => Object.fromEntries(plan.files)

/** The pins the plan found as `<path> <kind> <version>`, sorted. */
const pinsOf = (plan: PinPlan) =>
  plan.pins.map(pin => `${pin.path} ${pin.kind} ${pin.version}`).sort()

describe('currentVersion', () => {
  it('is the root packageManager version, though another pin is lower', () => {
    const files = new Map([
      ['package.json', packageJson('12.10.0')],
      ['Dockerfile', argDockerfile('11.5.1')]
    ])

    assert.equal(currentVersion(files), '12.10.0')
  })

  it('is the lowest pin by semver when the root package.json has no packageManager', () => {
    // 12.9.0 is lower than 12.10.0, though not as a string.
    const files = new Map([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      ['Dockerfile', argDockerfile('12.10.0')],
      ['docker/api.Dockerfile', npmDockerfile('12.9.0')],
      ['.github/workflows/ci.yml', actionSetupWorkflow('12.27.0')]
    ])

    assert.equal(currentVersion(files), '12.9.0')
  })

  it("leaves pnpm-lock.yaml's pin out when the root package.json has no packageManager, since the action cannot move it then", () => {
    const files = new Map([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      ['pnpm-lock.yaml', lockfilePinning('11.5.1')],
      ['Dockerfile', argDockerfile('12.10.0')]
    ])

    assert.equal(currentVersion(files), '12.10.0')
    assert.equal(
      currentVersion(
        new Map([...files].filter(([path]) => path !== 'Dockerfile'))
      ),
      null
    )
  })

  it('is null when the repository has no pin', () => {
    const files = new Map([
      ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
      [
        'docker/e2e.Dockerfile',
        'FROM node:24-slim\nARG pnpm_version\nRUN npm install -g pnpm@${pnpm_version}\n'
      ],
      ['.github/dependabot.yml', DEPENDABOT_CONFIG]
    ])

    assert.equal(currentVersion(files), null)
  })
})

describe('planPins', () => {
  describe('for a repository with every kind of pin below B', () => {
    const B = '12.17.0'
    const plan = (updateLockfile = lockfileStep(LOCKFILE_12_17_0)) =>
      planPins({
        files: EVERY_KIND_FILES,
        version: B,
        integrity: PNPM_12_17_0_INTEGRITY,
        updateLockfile
      })

    it('moves every pin below B to B, and plans exactly the files that hold one', async () => {
      assert.deepEqual(
        filesOf(await plan()),
        Object.fromEntries(EVERY_KIND_FILES_AT_12_17_0)
      )
    })

    it('passes the lockfile step the root package.json at B, with its hash, and plans the pnpm-lock.yaml it returns', async () => {
      const updateLockfile = lockfileStep(LOCKFILE_12_17_0)

      const { files } = await plan(updateLockfile)

      assert.equal(updateLockfile.mock.callCount(), 1)
      assert.equal(
        updateLockfile.mock.calls[0].arguments[0],
        PACKAGE_JSON_12_17_0
      )
      assert.equal(files.get('pnpm-lock.yaml'), LOCKFILE_12_17_0)
    })

    it('reports every pin it found, the one already at B included, and none taken from a variable', async () => {
      assert.deepEqual(pinsOf(await plan()), [
        '.github/workflows/format.yml actionSetup 10.32.1',
        'Dockerfile dockerfileArg 11.5.1',
        'a/b/Dockerfile.ci npmInstall 11.1.2',
        'docker/api.Dockerfile npmInstall 10.33.0',
        'infra/Dockerfile dockerfileArg 12.17.0',
        'package.json packageManager 12.8.1',
        'tools/setup/action.yml actionSetup 12.8.1'
      ])
    })

    it('reports A, the packageManager version, as the from-version, though Dockerfile pins are older', async () => {
      const { from } = await plan()

      assert.equal(currentVersion(EVERY_KIND_FILES), '12.8.1')
      assert.equal(from, '12.8.1')
    })
  })

  describe('when packageManager is already at B and other pins are older', () => {
    const B = '12.27.0'
    const files = new Map([
      ['package.json', packageJson(B)],
      ['pnpm-lock.yaml', lockfilePinning(B)],
      ['Dockerfile', argDockerfile('12.10.0')],
      ['docker/api.Dockerfile', npmDockerfile('11.5.1')],
      ['.github/dependabot.yml', DEPENDABOT_CONFIG]
    ])
    const plan = (updateLockfile = lockfileStep()) =>
      planPins({ files, version: B, integrity: integrityOf(B), updateLockfile })

    it('reports the lowest pin below B as the from-version, and the title and commit message built from the plan read `chore: bump pnpm from 11.5.1 to 12.27.0`', async () => {
      const result = await plan()

      assert.equal(result.from, '11.5.1')
      const text = buildPullRequestText({
        prefix: commitPrefix(files),
        from: result.from,
        to: B,
        versions: PNPM_RELEASES.map(release => release.version),
        paths: [...result.files.keys()]
      })
      assert.equal(text.title, 'chore: bump pnpm from 11.5.1 to 12.27.0')
      assert.equal(
        text.commitMessage,
        'chore: bump pnpm from 11.5.1 to 12.27.0'
      )
    })

    it('still reports A as the packageManager version', () => {
      assert.equal(currentVersion(files), B)
    })

    it('leaves the pins already at B out of the plan, and calls no lockfile step', async () => {
      const updateLockfile = lockfileStep()

      const result = await plan(updateLockfile)

      assert.deepEqual(filesOf(result), {
        Dockerfile: argDockerfile(B),
        'docker/api.Dockerfile': npmDockerfile(B)
      })
      assert.deepEqual(pinsOf(result), [
        'Dockerfile dockerfileArg 12.10.0',
        'docker/api.Dockerfile npmInstall 11.5.1',
        'package.json packageManager 12.27.0'
      ])
      assert.equal(updateLockfile.mock.callCount(), 0)
    })
  })

  describe('when packageManager is above B (pins above B are left alone)', () => {
    const B = '12.29.0'

    it('leaves package.json out of the plan, calls no lockfile step, and reports the lowest pin below B as the from-version', async () => {
      const updateLockfile = lockfileStep()

      const result = await planPins({
        files: new Map([
          ['package.json', packageJson('12.30.0')],
          ['pnpm-lock.yaml', lockfilePinning('12.30.0')],
          ['Dockerfile', argDockerfile('12.10.0')]
        ]),
        version: B,
        integrity: integrityOf(B),
        updateLockfile
      })

      assert.deepEqual(filesOf(result), { Dockerfile: argDockerfile(B) })
      assert.equal(result.from, '12.10.0')
      assert.equal(updateLockfile.mock.callCount(), 0)
    })

    it("calls no lockfile step, and leaves pnpm-lock.yaml out of the from-version, when only pnpm-lock.yaml's pin is below B", async () => {
      const updateLockfile = lockfileStep(lockfilePinning(B))

      const result = await planPins({
        files: new Map([
          ['package.json', packageJson('12.30.0')],
          ['pnpm-lock.yaml', lockfilePinning('12.26.0')],
          ['Dockerfile', argDockerfile('12.10.0')]
        ]),
        version: B,
        integrity: integrityOf(B),
        updateLockfile
      })

      assert.deepEqual(filesOf(result), { Dockerfile: argDockerfile(B) })
      assert.equal(result.from, '12.10.0')
      assert.equal(updateLockfile.mock.callCount(), 0)
    })

    it('leaves a pin above B alone in a file whose other pin it moves to B', async () => {
      const dockerfile = (argVersion: string, npmVersion: string) =>
        `FROM node:24-slim\nARG PNPM_VERSION=${argVersion}\nRUN npm install -g pnpm@${npmVersion}\n`

      const result = await planPins({
        files: new Map([['Dockerfile', dockerfile('12.30.0', '12.10.0')]]),
        version: B,
        integrity: integrityOf(B),
        updateLockfile: lockfileStep()
      })

      assert.deepEqual(filesOf(result), {
        Dockerfile: dockerfile('12.30.0', B)
      })
      assert.deepEqual(pinsOf(result), [
        'Dockerfile dockerfileArg 12.30.0',
        'Dockerfile npmInstall 12.10.0'
      ])
      assert.equal(result.from, '12.10.0')
    })
  })

  it('with no root packageManager, moves the Dockerfile pins, reports the lowest pin as A and the from-version, and calls no lockfile step', async () => {
    const B = '12.27.0'
    const updateLockfile = lockfileStep()

    const result = await planPins({
      files: new Map([
        ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
        ['Dockerfile', argDockerfile('11.5.1')],
        ['docker/api.Dockerfile', npmDockerfile('12.10.0')]
      ]),
      version: B,
      integrity: integrityOf(B),
      updateLockfile
    })

    assert.deepEqual(filesOf(result), {
      Dockerfile: argDockerfile(B),
      'docker/api.Dockerfile': npmDockerfile(B)
    })
    assert.equal(result.from, '11.5.1')
    assert.equal(updateLockfile.mock.callCount(), 0)
  })

  describe("with no root packageManager, so that pnpm-lock.yaml's pin cannot move", () => {
    const B = '12.27.0'

    it('plans no file and reports no from-version when that pin is the only one below B', async () => {
      const updateLockfile = lockfileStep(lockfilePinning(B))

      const result = await planPins({
        files: new Map([
          ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
          ['pnpm-lock.yaml', lockfilePinning('12.8.1')],
          ['Dockerfile', argDockerfile(B)]
        ]),
        version: B,
        integrity: integrityOf(B),
        updateLockfile
      })

      assert.deepEqual(filesOf(result), {})
      assert.equal(result.from, null)
      assert.equal(updateLockfile.mock.callCount(), 0)
    })

    it('reports the lowest pin it moves as the from-version, not the lower one in pnpm-lock.yaml', async () => {
      const result = await planPins({
        files: new Map([
          ['package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER],
          ['pnpm-lock.yaml', lockfilePinning('11.5.1')],
          ['Dockerfile', argDockerfile('12.10.0')]
        ]),
        version: B,
        integrity: integrityOf(B),
        updateLockfile: lockfileStep()
      })

      assert.deepEqual(filesOf(result), { Dockerfile: argDockerfile(B) })
      assert.equal(result.from, '12.10.0')
    })
  })

  describe('calls no lockfile step', () => {
    const B = '12.17.0'

    for (const [what, files] of [
      [
        'when there is no pnpm-lock.yaml',
        [['package.json', packageJson('12.8.1')]]
      ],
      [
        'when packageManager names another package manager',
        [
          ['package.json', PACKAGE_JSON_YARN],
          ['pnpm-lock.yaml', LOCKFILE_12_8_1]
        ]
      ],
      [
        'when packageManager is at B and pnpm-lock.yaml has no entry',
        [
          ['package.json', packageJson(B)],
          ['pnpm-lock.yaml', LOCKFILE_NO_ENV]
        ]
      ]
    ] as const) {
      it(what, async () => {
        const updateLockfile = lockfileStep(LOCKFILE_12_17_0)

        await planPins({
          files: new Map(files),
          version: B,
          integrity: PNPM_12_17_0_INTEGRITY,
          updateLockfile
        })

        assert.equal(updateLockfile.mock.callCount(), 0)
      })
    }
  })

  it('leaves pnpm-lock.yaml out of the plan when the lockfile step returns it unchanged', async () => {
    const B = '11.29.0'

    const result = await planPins({
      files: new Map([
        ['package.json', packageJson('11.5.1')],
        ['pnpm-lock.yaml', LOCKFILE_NO_ENV]
      ]),
      version: B,
      integrity: integrityOf(B),
      updateLockfile: lockfileStep(LOCKFILE_NO_ENV)
    })

    assert.deepEqual(filesOf(result), { 'package.json': packageJson(B) })
    assert.equal(result.from, '11.5.1')
  })

  it("runs the lockfile step when only pnpm-lock.yaml's pin is below B, and reports that pin as the from-version", async () => {
    const B = '12.27.0'
    const updateLockfile = lockfileStep(lockfilePinning(B))

    const result = await planPins({
      files: new Map([
        ['package.json', packageJson(B)],
        ['pnpm-lock.yaml', lockfilePinning('12.26.0')]
      ]),
      version: B,
      integrity: integrityOf(B),
      updateLockfile
    })

    assert.deepEqual(filesOf(result), {
      'pnpm-lock.yaml': lockfilePinning(B)
    })
    assert.equal(updateLockfile.mock.callCount(), 1)
    assert.equal(updateLockfile.mock.calls[0].arguments[0], packageJson(B))
    assert.equal(result.from, '12.26.0')
  })
})
