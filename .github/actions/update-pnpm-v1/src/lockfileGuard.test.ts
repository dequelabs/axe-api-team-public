import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import lockfileGuard from './lockfileGuard.ts'
import {
  LOCKFILE_12_8_1,
  LOCKFILE_12_17_0,
  LOCKFILE_NO_ENV,
  REPO_PNPM_INTEGRITY
} from './fixtures.ts'

/** Replaces the one occurrence of `from` in a fixture. */
function replaceOnce(text: string, from: string, to: string): string {
  const at = text.indexOf(from)
  assert.ok(
    at !== -1 && text.indexOf(from, at + 1) === -1,
    `the fixture must hold ${JSON.stringify(from)} exactly once`
  )
  return text.slice(0, at) + to + text.slice(at + from.length)
}

describe('lockfileGuard', () => {
  it("accepts a lockfile that differs only in pnpm's own env-document entries, an engines line included", () => {
    assert.equal(
      lockfileGuard(LOCKFILE_12_8_1, LOCKFILE_12_17_0),
      LOCKFILE_12_17_0
    )
  })

  it('accepts an env document that pnpm B added to a lockfile that had none', () => {
    assert.equal(
      lockfileGuard(LOCKFILE_NO_ENV, LOCKFILE_12_17_0),
      LOCKFILE_12_17_0
    )
  })

  it('throws, naming the entry, when a package in the second document changed', () => {
    const after = replaceOnce(
      LOCKFILE_12_17_0,
      'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==',
      'sha512-AAAAubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=='
    )

    assert.throws(() => lockfileGuard(LOCKFILE_12_8_1, after), /ms@2\.1\.3/)
  })

  it('says, when it throws, that no branch or pull request was written, and how to bump pnpm instead', () => {
    const after = replaceOnce(
      LOCKFILE_12_17_0,
      'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==',
      'sha512-AAAAubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=='
    )

    assert.throws(
      () => lockfileGuard(LOCKFILE_12_8_1, after),
      (error: Error) => {
        assert.match(error.message, /no branch or pull request was written/i)
        assert.match(error.message, /by hand/)
        assert.match(error.message, /hold-major/)
        return true
      }
    )
  })

  it("throws, naming the entry, when the second document's own pnpm@12.8.1 entry changed", () => {
    const after = replaceOnce(
      LOCKFILE_12_17_0,
      `  pnpm@12.8.1:\n    resolution: {integrity: ${REPO_PNPM_INTEGRITY}}\n    engines: {node: '>=18.*'}`,
      `  pnpm@12.8.1:\n    resolution: {integrity: ${REPO_PNPM_INTEGRITY}}\n    engines: {node: '>=18'}`
    )

    assert.throws(() => lockfileGuard(LOCKFILE_12_8_1, after), /pnpm@12\.8\.1/)
  })

  it('throws, naming the importer, when an importer in the second document changed', () => {
    const after = replaceOnce(
      LOCKFILE_12_17_0,
      '  packages/app:\n    dependencies:\n      ms:\n        specifier: 2.1.3',
      '  packages/app:\n    dependencies:\n      ms:\n        specifier: ^2.1.3'
    )

    assert.throws(() => lockfileGuard(LOCKFILE_12_8_1, after), /packages\/app/)
  })

  it('throws, naming the entry, when a configDependencies entry other than pnpm changed', () => {
    const before = replaceOnce(
      LOCKFILE_12_8_1,
      '    configDependencies: {}\n',
      '    configDependencies:\n      example-config:\n        specifier: 1.0.0\n        version: 1.0.0\n'
    )
    const after = replaceOnce(
      LOCKFILE_12_17_0,
      '    configDependencies: {}\n',
      '    configDependencies:\n      example-config:\n        specifier: 1.1.0\n        version: 1.1.0\n'
    )

    assert.throws(() => lockfileGuard(before, after), /example-config/)
  })

  for (const [what, from, to] of [
    [
      're-quoted',
      "---\nlockfileVersion: '9.0'\n\nsettings:",
      '---\nlockfileVersion: "9.0"\n\nsettings:'
    ],
    [
      'reordered',
      'settings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n',
      'settings:\n  excludeLinksFromLockfile: false\n  autoInstallPeers: true\n'
    ],
    [
      'rewritten in flow style',
      'settings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n',
      'settings: {autoInstallPeers: true, excludeLinksFromLockfile: false}\n'
    ]
  ]) {
    it(`throws, naming the main document, when its values are the same but ${what}`, () => {
      const after = replaceOnce(LOCKFILE_12_17_0, from, to)

      assert.throws(
        () => lockfileGuard(LOCKFILE_12_8_1, after),
        /main document/
      )
    })
  }
})
