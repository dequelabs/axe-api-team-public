import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import {
  findPackageManagerPin,
  otherHashPackageManager,
  rewritePackageManager,
  unsatisfiedPnpmRange
} from './packageManager.ts'
import {
  PACKAGE_JSON_12_8_1,
  PACKAGE_JSON_12_17_0,
  PACKAGE_JSON_NO_PACKAGE_MANAGER,
  PACKAGE_JSON_UNSUFFIXED,
  PACKAGE_JSON_UNSUFFIXED_12_17_0,
  PACKAGE_JSON_YARN,
  PNPM_12_17_0_INTEGRITY,
  REPO_PNPM_INTEGRITY
} from './fixtures.ts'

describe('findPackageManagerPin', () => {
  it('reports the packageManager version and its place, not the hash or other mentions', () => {
    const before = '"packageManager": "pnpm@'
    const start = PACKAGE_JSON_12_8_1.indexOf(before) + before.length

    assert.deepEqual(
      findPackageManagerPin('package.json', PACKAGE_JSON_12_8_1),
      {
        path: 'package.json',
        kind: 'packageManager',
        version: '12.8.1',
        start,
        end: start + '12.8.1'.length
      }
    )
  })

  it('reports a pin with no hash suffix', () => {
    const pin = findPackageManagerPin('package.json', PACKAGE_JSON_UNSUFFIXED)

    assert.equal(pin?.version, '11.5.1')
    assert.equal(PACKAGE_JSON_UNSUFFIXED.slice(pin?.start, pin?.end), '11.5.1')
  })

  it('reports no pin when packageManager names another package manager', () => {
    assert.equal(findPackageManagerPin('package.json', PACKAGE_JSON_YARN), null)
  })

  it('reports no pin when there is no packageManager', () => {
    assert.equal(
      findPackageManagerPin('package.json', PACKAGE_JSON_NO_PACKAGE_MANAGER),
      null
    )
  })

  it('reports the root packageManager, not one in a nested object before it', () => {
    const content =
      '{"tool":{"packageManager":"pnpm@10.33.0"},"packageManager":"pnpm@12.8.1"}'
    const start = content.lastIndexOf('pnpm@') + 'pnpm@'.length

    assert.deepEqual(findPackageManagerPin('package.json', content), {
      path: 'package.json',
      kind: 'packageManager',
      version: '12.8.1',
      start,
      end: start + '12.8.1'.length
    })
  })

  for (const [what, content] of [
    [
      'only a nested object',
      '{\n  "name": "example-app",\n  "tool": { "packageManager": "pnpm@10.33.0" }\n}\n'
    ],
    [
      'only an object in an array',
      '{\n  "name": "example-app",\n  "tools": [{ "packageManager": "pnpm@10.33.0" }]\n}\n'
    ],
    [
      'only a root value, not a key',
      '{\n  "name": "packageManager",\n  "description": "pnpm@10.33.0"\n}\n'
    ]
  ]) {
    it(`reports no pin when ${what} names packageManager`, () => {
      assert.equal(findPackageManagerPin('package.json', content), null)
    })
  }

  it('reports the last of duplicate root packageManager keys, as JSON.parse does', () => {
    const content =
      '{\n  "packageManager": "pnpm@10.33.0",\n  "packageManager": "pnpm@12.8.1"\n}\n'

    assert.equal(
      findPackageManagerPin('package.json', content)?.version,
      JSON.parse(content).packageManager.replace('pnpm@', '')
    )
    assert.equal(
      findPackageManagerPin(
        'package.json',
        '{\n  "packageManager": "pnpm@10.33.0",\n  "packageManager": null\n}\n'
      ),
      null
    )
  })
})

describe('rewritePackageManager', () => {
  it("keeps the +sha512 suffix with the hex of B's dist.integrity and changes no other byte", () => {
    // PACKAGE_JSON_12_17_0's hash is `shasum -a 512` of pnpm-12.17.0.tgz,
    // and its description still mentions pnpm@12.8.1.
    assert.equal(
      rewritePackageManager(
        PACKAGE_JSON_12_8_1,
        '12.17.0',
        PNPM_12_17_0_INTEGRITY
      ),
      PACKAGE_JSON_12_17_0
    )
  })

  it("turns this repository's pnpm-lock.yaml integrity for pnpm@12.8.1 into its package.json hash", () => {
    assert.equal(
      rewritePackageManager(
        PACKAGE_JSON_12_17_0,
        '12.8.1',
        REPO_PNPM_INTEGRITY
      ),
      PACKAGE_JSON_12_8_1
    )
  })

  it('leaves a pin with no hash suffix without one', () => {
    assert.equal(
      rewritePackageManager(
        PACKAGE_JSON_UNSUFFIXED,
        '12.17.0',
        PNPM_12_17_0_INTEGRITY
      ),
      PACKAGE_JSON_UNSUFFIXED_12_17_0
    )
  })

  it('moves the root packageManager and leaves one in a nested object before it unchanged', () => {
    const nested = '"tool": { "packageManager": "pnpm@10.33.0+sha512.0123" }'

    assert.equal(
      rewritePackageManager(
        PACKAGE_JSON_12_8_1.replace('{', `{\n  ${nested},`),
        '12.17.0',
        PNPM_12_17_0_INTEGRITY
      ),
      PACKAGE_JSON_12_17_0.replace('{', `{\n  ${nested},`)
    )
  })

  it('leaves a package.json whose packageManager is not pnpm unchanged', () => {
    assert.equal(
      rewritePackageManager(
        PACKAGE_JSON_YARN,
        '12.17.0',
        PNPM_12_17_0_INTEGRITY
      ),
      PACKAGE_JSON_YARN
    )
  })
})

describe('otherHashPackageManager', () => {
  for (const algorithm of ['sha1', 'sha224', 'sha256']) {
    it(`reports a pnpm packageManager whose Corepack hash is +${algorithm}, which findPackageManagerPin does not report`, () => {
      const value = `pnpm@9.15.0+${algorithm}.0123456789abcdef`
      const content = `{\n  "name": "example-app",\n  "packageManager": "${value}"\n}\n`

      assert.equal(otherHashPackageManager(content), value)
      assert.equal(findPackageManagerPin('package.json', content), null)
    })
  }

  for (const [what, content] of [
    ['a +sha512 hash', PACKAGE_JSON_12_8_1],
    ['no hash', PACKAGE_JSON_UNSUFFIXED],
    ['another package manager', PACKAGE_JSON_YARN],
    ['no packageManager', PACKAGE_JSON_NO_PACKAGE_MANAGER]
  ]) {
    it(`reports nothing for a package.json with ${what}`, () => {
      assert.equal(otherHashPackageManager(content), null)
    })
  }

  it('reads the root packageManager, not one in a nested object before it', () => {
    const sha256 = 'pnpm@9.15.0+sha256.0123456789abcdef'
    const sha512 = 'pnpm@9.15.0+sha512.0123456789abcdef'
    const content = (nested: string, root: string) =>
      `{\n  "tool": { "packageManager": "${nested}" },\n  "packageManager": "${root}"\n}\n`

    assert.equal(otherHashPackageManager(content(sha256, sha512)), null)
    assert.equal(otherHashPackageManager(content(sha512, sha256)), sha256)
  })
})

describe('unsatisfiedPnpmRange', () => {
  /** A root package.json pinned to pnpm 11.1.2 that also declares `fields`. */
  const declaring = (fields: Record<string, unknown>) =>
    JSON.stringify(
      { name: 'example-app', packageManager: 'pnpm@11.1.2', ...fields },
      null,
      2
    )

  for (const [what, fields, declared] of [
    ['an exact engines.pnpm', { engines: { pnpm: '11.1.2' } }, 'engines.pnpm'],
    ['an engines.pnpm range', { engines: { pnpm: '^11' } }, 'engines.pnpm'],
    [
      'a devEngines.packageManager for pnpm',
      { devEngines: { packageManager: { name: 'pnpm', version: '^11' } } },
      'devEngines.packageManager'
    ],
    [
      'a devEngines.packageManager list naming pnpm',
      {
        devEngines: {
          packageManager: [
            { name: 'yarn', version: '^4' },
            { name: 'pnpm', version: '11.x', onFail: 'error' }
          ]
        }
      },
      'devEngines.packageManager'
    ]
  ] as const) {
    it(`names ${what} that B, 12.27.0, does not satisfy`, () => {
      const range = unsatisfiedPnpmRange(declaring(fields), '12.27.0')

      assert.ok(range?.includes(declared), `names ${declared}: ${range}`)
    })
  }

  for (const [what, fields] of [
    ['no engines or devEngines', {}],
    ['an engines.pnpm range B satisfies', { engines: { pnpm: '>=11' } }],
    ['only engines.node', { engines: { node: '>=24' } }],
    [
      'a devEngines.packageManager range B satisfies',
      { devEngines: { packageManager: { name: 'pnpm', version: '>=11' } } }
    ],
    [
      'a devEngines.packageManager for another package manager',
      { devEngines: { packageManager: { name: 'yarn', version: '^4' } } }
    ],
    [
      'a devEngines.packageManager for pnpm with no version',
      { devEngines: { packageManager: { name: 'pnpm' } } }
    ]
  ] as const) {
    it(`reports nothing for a package.json with ${what}`, () => {
      assert.equal(unsatisfiedPnpmRange(declaring(fields), '12.27.0'), null)
    })
  }

  it('reads a package.json that starts with a UTF-8 byte-order mark, as npm, Node.js and pnpm do', () => {
    const bom = '\uFEFF'

    assert.equal(unsatisfiedPnpmRange(bom + declaring({}), '12.27.0'), null)
    assert.equal(
      unsatisfiedPnpmRange(
        bom + declaring({ engines: { pnpm: '11.1.2' } }),
        '12.27.0'
      ),
      'engines.pnpm "11.1.2"'
    )
  })
})
