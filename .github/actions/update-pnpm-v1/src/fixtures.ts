// Test fixtures. Organization and repository names are generic.
import type { PnpmRelease } from './registry'

/** This repository's own pin, from its root package.json `packageManager`. */
export const REPO_PACKAGE_MANAGER =
  'pnpm@12.8.1+sha512.f64ba907507f5ceafe06c8d38e6052d0179444580ec1279ddd5bfc11cb48aa8a2644b66598e07e761da84872a9fc57d5f902b87fa49d024198d558612aabbe45'

/** This repository's pnpm-lock.yaml integrity for `pnpm@12.8.1`, the same tarball as REPO_PACKAGE_MANAGER's hash. */
export const REPO_PNPM_INTEGRITY =
  'sha512-9kupB1B/XOr+BsjTjmBS0BeURFgOwSed3Vv8EctIqoomRLZlmOB+dh2oSHKp/FfV+QK4f6SdAkGY1VhhKqu+RQ=='

/** `dist.integrity` of pnpm@12.17.0 at https://registry.npmjs.org/pnpm/12.17.0. */
export const PNPM_12_17_0_INTEGRITY =
  'sha512-uNIj6+wEtYContIG2qcdG8y2oe4dUu+pXMOw23UnFWHfjw2OLEOt05xewIAYr3qKlRCOcJD5Win4hye3pA/VPQ=='

/** `shasum -a 512` of https://registry.npmjs.org/pnpm/-/pnpm-12.17.0.tgz, the hash Corepack checks. */
export const PNPM_12_17_0_SHA512 =
  'b8d223ebec04b580a89ed206daa71d1bccb6a1ee1d52efa95cc3b0db75271561df8f0d8e2c43add39c5ec08018af7a8a95108e7090f95a29f88727b7a40fd53d'

/** A root package.json pinned to pnpm 12.8.1 with a Corepack hash. Its description mentions the version too. */
export const PACKAGE_JSON_12_8_1 = `{
  "name": "example-app",
  "private": true,
  "description": "Built with pnpm@12.8.1",
  "packageManager": "${REPO_PACKAGE_MANAGER}",
  "engines": {
    "node": ">=24"
  }
}
`

/** PACKAGE_JSON_12_8_1 moved to pnpm 12.17.0: only the packageManager value differs. */
export const PACKAGE_JSON_12_17_0 = `{
  "name": "example-app",
  "private": true,
  "description": "Built with pnpm@12.8.1",
  "packageManager": "pnpm@12.17.0+sha512.${PNPM_12_17_0_SHA512}",
  "engines": {
    "node": ">=24"
  }
}
`

/** A tab-indented package.json with no hash suffix and no trailing newline. */
export const PACKAGE_JSON_UNSUFFIXED =
  '{\n\t"packageManager": "pnpm@11.5.1",\n\t"name": "tabbed"\n}'

/** PACKAGE_JSON_UNSUFFIXED moved to pnpm 12.17.0. */
export const PACKAGE_JSON_UNSUFFIXED_12_17_0 =
  '{\n\t"packageManager": "pnpm@12.17.0",\n\t"name": "tabbed"\n}'

export const PACKAGE_JSON_YARN = `{
  "name": "yarn-app",
  "packageManager": "yarn@4.5.0"
}
`

export const PACKAGE_JSON_NO_PACKAGE_MANAGER = `{
  "name": "no-pin"
}
`

/**
 * pnpm-lock.yaml's env document as pnpm 12.8.1 writes it, cut to two
 * platforms. Entries are this repository's pnpm-lock.yaml lines.
 */
export const ENV_DOCUMENT_12_8_1 = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.8.1
        version: 12.8.1

packages:

  '@pnpm/exe.darwin-arm64@12.8.1':
    resolution: {integrity: sha512-/rwavvMQJsl2RIxOHBnDF+4Gk+fhQFAY4M3PQZoKskJOEnaJcygG9p1xby6wcQcbS4d9dIubv09CQhufTgfmpw==}
    cpu: [arm64]
    os: [darwin]

  '@pnpm/exe.linux-x64@12.8.1':
    resolution: {integrity: sha512-8bDZ0lZlCdi2rvnFul7EYgcC7zKeWSe76y8JV2oXobaS8p9i9d6PSf6LgLtTM0fI7R9Oh4eLCbveXyNDMmvZ+g==}
    cpu: [x64]
    os: [linux]
    libc: [glibc]

  pnpm@12.8.1:
    resolution: {integrity: ${REPO_PNPM_INTEGRITY}}
    engines: {node: '>=18.*'}
    hasBin: true

snapshots:

  '@pnpm/exe.darwin-arm64@12.8.1':
    optional: true

  '@pnpm/exe.linux-x64@12.8.1':
    optional: true

  pnpm@12.8.1:
    optionalDependencies:
      '@pnpm/exe.darwin-arm64': 12.8.1
      '@pnpm/exe.linux-x64': 12.8.1

`

/**
 * The env document as pnpm 12.17.0 writes it for itself, cut to the same
 * two platforms. pnpm's own `engines` line changed from 12.8.1's.
 */
export const ENV_DOCUMENT_12_17_0 = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.17.0
        version: 12.17.0

packages:

  '@pnpm/exe.darwin-arm64@12.17.0':
    resolution: {integrity: sha512-0nkEqRLIbrm7dWl+p2EPpmyNKyM0bbdPEovdtMhHYbhkO+Vls38S+6emkx8kSTAr75BNXYXkCl4RtGinGG4Erg==}
    cpu: [arm64]
    os: [darwin]

  '@pnpm/exe.linux-x64@12.17.0':
    resolution: {integrity: sha512-vQAusDzMofc/Ee4KOUYjE6FWeHOlMGQyvhR7W39QSamVeJWS16co/n+bhjdjwjI3UFh8IWOpamvTS+b4lvQUog==}
    cpu: [x64]
    os: [linux]
    libc: [glibc]

  pnpm@12.17.0:
    resolution: {integrity: ${PNPM_12_17_0_INTEGRITY}}
    engines: {node: '>=18'}
    hasBin: true

snapshots:

  '@pnpm/exe.darwin-arm64@12.17.0':
    optional: true

  '@pnpm/exe.linux-x64@12.17.0':
    optional: true

  pnpm@12.17.0:
    optionalDependencies:
      '@pnpm/exe.darwin-arm64': 12.17.0
      '@pnpm/exe.linux-x64': 12.17.0

`

/**
 * pnpm-lock.yaml's main document. The workspace root has pnpm 12.8.1 as a
 * devDependency, so `pnpm@12.8.1` and `@pnpm/exe.linux-x64@12.8.1` are
 * also keys here, outside pnpm's own env document.
 */
export const MAIN_DOCUMENT = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    devDependencies:
      pnpm:
        specifier: 12.8.1
        version: 12.8.1

  packages/app:
    dependencies:
      ms:
        specifier: 2.1.3
        version: 2.1.3

packages:

  '@pnpm/exe.linux-x64@12.8.1':
    resolution: {integrity: sha512-8bDZ0lZlCdi2rvnFul7EYgcC7zKeWSe76y8JV2oXobaS8p9i9d6PSf6LgLtTM0fI7R9Oh4eLCbveXyNDMmvZ+g==}
    cpu: [x64]
    os: [linux]
    libc: [glibc]

  ms@2.1.3:
    resolution: {integrity: sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==}

  pnpm@12.8.1:
    resolution: {integrity: ${REPO_PNPM_INTEGRITY}}
    engines: {node: '>=18.*'}
    hasBin: true

snapshots:

  '@pnpm/exe.linux-x64@12.8.1':
    optional: true

  ms@2.1.3: {}

  pnpm@12.8.1:
    optionalDependencies:
      '@pnpm/exe.linux-x64': 12.8.1
`

/** A pnpm 12 lockfile whose env document pins pnpm 12.8.1. */
export const LOCKFILE_12_8_1 = `${ENV_DOCUMENT_12_8_1}---\n${MAIN_DOCUMENT}`

/** LOCKFILE_12_8_1 after pnpm 12.17.0 recorded itself: only the env document differs. */
export const LOCKFILE_12_17_0 = `${ENV_DOCUMENT_12_17_0}---\n${MAIN_DOCUMENT}`

/** The same project's lockfile with no env document, as pnpm 10 and 11 write it. */
export const LOCKFILE_NO_ENV = MAIN_DOCUMENT

/**
 * pnpm 11.5.1 and pnpm 10.33.0, each run directly in a project with the
 * package.json below and `pnpm install --lockfile-only`, write this
 * lockfile byte for byte. It has no env document and no
 * `packageManagerDependencies`.
 */
const LOCKFILE_WRITTEN_BY_PNPM_10_AND_11 = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      ms:
        specifier: 2.1.3
        version: 2.1.3

packages:

  ms@2.1.3:
    resolution: {integrity: sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==}

snapshots:

  ms@2.1.3: {}
`

export interface ProjectFixture {
  packageJson: string
  lockfile: string
  /** The project's pnpm-workspace.yaml, when it has one. */
  workspace?: string
}

/**
 * The env document pnpm 12.8.1 wrote at the top of this repository's
 * pnpm-lock.yaml (at the commit this action was built on), for itself and
 * every platform.
 */
const ENV_DOCUMENT_WRITTEN_BY_PNPM_12_8_1 = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.8.1
        version: 12.8.1

packages:

  '@pnpm/exe.android-arm64@12.8.1':
    resolution: {integrity: sha512-siDxcidfz5eM6L2tJfik+i2bbUEw8UC7MZ3Yl2HYdRmqbdhHGAOQACtOOu6QVW4Jul4/w5wVKm+wM8ACtgh1Pg==}
    cpu: [arm64]
    os: [android]

  '@pnpm/exe.android-x64@12.8.1':
    resolution: {integrity: sha512-0F/uqPRc3aN4vLHsa0f+6fTtmsigFQ9/yxEU43fionF//pNHEd5e97b3w/nKIgqYMCUQCJphmBRMA9Q8/wlo9Q==}
    cpu: [x64]
    os: [android]

  '@pnpm/exe.darwin-arm64@12.8.1':
    resolution: {integrity: sha512-/rwavvMQJsl2RIxOHBnDF+4Gk+fhQFAY4M3PQZoKskJOEnaJcygG9p1xby6wcQcbS4d9dIubv09CQhufTgfmpw==}
    cpu: [arm64]
    os: [darwin]

  '@pnpm/exe.darwin-x64@12.8.1':
    resolution: {integrity: sha512-htYt2gN7zqJKLhC99Ft6EUiO7myjZAZXfmGCTJUL1v+o7vE9hZdE1+fAkk4Oj1ZHNRti6b2woOxEkRkAusi8OQ==}
    cpu: [x64]
    os: [darwin]

  '@pnpm/exe.freebsd-x64@12.8.1':
    resolution: {integrity: sha512-PB5BULNgytxvExoOXUUeseS/DcpPENs+cg3iA6xHHeaLT4ctEGKSGXEbuj7USeqvo8JBpAx039hivnbzGqDwnA==}
    cpu: [x64]
    os: [freebsd]

  '@pnpm/exe.linux-arm64-musl@12.8.1':
    resolution: {integrity: sha512-kKeyC/ArjrgdciQRBrOL0j9HtOI4gDRgoyP+eJ1CQKyadpKlf/DhDDyspXe07R3B9KagTVLUF2nlt6Dr5quFIg==}
    cpu: [arm64]
    os: [linux]
    libc: [musl]

  '@pnpm/exe.linux-arm64@12.8.1':
    resolution: {integrity: sha512-q4s9a9X2O3N9aeUFooW24orNrxvu20+jyVUFR5RanPCqOKKPBrgs2iywMkBBx1aXkkzdWT54/mfz8Be8sJlWEw==}
    cpu: [arm64]
    os: [linux]
    libc: [glibc]

  '@pnpm/exe.linux-ppc64@12.8.1':
    resolution: {integrity: sha512-F7XSjKJthwCh/L6abZiMpAfo2Cm61SZIT3e4dfgiIjESndlWaXCnfLKngSgZ/SEMsdmHT6dud3+kWIB3tw0/xQ==}
    cpu: [ppc64]
    os: [linux]
    libc: [glibc]

  '@pnpm/exe.linux-riscv64@12.8.1':
    resolution: {integrity: sha512-z1ecpIK/ZY08Unk69KWWE9867oaKUytGUjrHnBoGFAAhsK+q+0cfvBH+f5fWobJ7FX97leMlLO+gkJolddM45Q==}
    cpu: [riscv64]
    os: [linux]
    libc: [glibc]

  '@pnpm/exe.linux-s390x@12.8.1':
    resolution: {integrity: sha512-KU6tnrBfu4uKXTq6N5qJwSm8FSrs9Wc8b5AUEsHK9bRXwNdsZ1/lRxG1++X29SKRW9OSNuDSjxASv5mAvGo1gA==}
    cpu: [s390x]
    os: [linux]
    libc: [glibc]

  '@pnpm/exe.linux-x64-musl@12.8.1':
    resolution: {integrity: sha512-eUE8BWJkDr2tJb/yrk0yVnszlmNqFarVxUlqiZ9BAkct28Nq/5g2H0tvMDmPA7fAQW3STNj+omJPPRVT+4s5sQ==}
    cpu: [x64]
    os: [linux]
    libc: [musl]

  '@pnpm/exe.linux-x64@12.8.1':
    resolution: {integrity: sha512-8bDZ0lZlCdi2rvnFul7EYgcC7zKeWSe76y8JV2oXobaS8p9i9d6PSf6LgLtTM0fI7R9Oh4eLCbveXyNDMmvZ+g==}
    cpu: [x64]
    os: [linux]
    libc: [glibc]

  '@pnpm/exe.win32-arm64@12.8.1':
    resolution: {integrity: sha512-MsT0dlrRxnCRCHCaosNbhWpEiAFnFuMEu3KuDJDU41BXgTwiINxU8goloUSUDejWZUqKaUqNC/qUTihl9nFtqg==}
    cpu: [arm64]
    os: [win32]

  '@pnpm/exe.win32-x64@12.8.1':
    resolution: {integrity: sha512-SWtPe0PsbTTk//gJND10tMdOfCYjrkq5+qV49hzVhY7xz2iJ339Rc+xwASlcvbwTfrvH39YNqpKYibD+CRGLwA==}
    cpu: [x64]
    os: [win32]

  pnpm@12.8.1:
    resolution: {integrity: sha512-9kupB1B/XOr+BsjTjmBS0BeURFgOwSed3Vv8EctIqoomRLZlmOB+dh2oSHKp/FfV+QK4f6SdAkGY1VhhKqu+RQ==}
    engines: {node: '>=18.*'}
    hasBin: true

snapshots:

  '@pnpm/exe.android-arm64@12.8.1':
    optional: true

  '@pnpm/exe.android-x64@12.8.1':
    optional: true

  '@pnpm/exe.darwin-arm64@12.8.1':
    optional: true

  '@pnpm/exe.darwin-x64@12.8.1':
    optional: true

  '@pnpm/exe.freebsd-x64@12.8.1':
    optional: true

  '@pnpm/exe.linux-arm64-musl@12.8.1':
    optional: true

  '@pnpm/exe.linux-arm64@12.8.1':
    optional: true

  '@pnpm/exe.linux-ppc64@12.8.1':
    optional: true

  '@pnpm/exe.linux-riscv64@12.8.1':
    optional: true

  '@pnpm/exe.linux-s390x@12.8.1':
    optional: true

  '@pnpm/exe.linux-x64-musl@12.8.1':
    optional: true

  '@pnpm/exe.linux-x64@12.8.1':
    optional: true

  '@pnpm/exe.win32-arm64@12.8.1':
    optional: true

  '@pnpm/exe.win32-x64@12.8.1':
    optional: true

  pnpm@12.8.1:
    optionalDependencies:
      '@pnpm/exe.android-arm64': 12.8.1
      '@pnpm/exe.android-x64': 12.8.1
      '@pnpm/exe.darwin-arm64': 12.8.1
      '@pnpm/exe.darwin-x64': 12.8.1
      '@pnpm/exe.freebsd-x64': 12.8.1
      '@pnpm/exe.linux-arm64': 12.8.1
      '@pnpm/exe.linux-arm64-musl': 12.8.1
      '@pnpm/exe.linux-ppc64': 12.8.1
      '@pnpm/exe.linux-riscv64': 12.8.1
      '@pnpm/exe.linux-s390x': 12.8.1
      '@pnpm/exe.linux-x64': 12.8.1
      '@pnpm/exe.linux-x64-musl': 12.8.1
      '@pnpm/exe.win32-arm64': 12.8.1
      '@pnpm/exe.win32-x64': 12.8.1

`

/**
 * A pnpm 12.8.1 project: the package.json below, pinned with a Corepack
 * hash, and a lockfile with pnpm 12.8.1's env document in front of the main
 * document for the same dependency. Unlike a copy of this repository, it
 * stays below B when this repository's own pin moves.
 */
export const PNPM_12_PROJECT: ProjectFixture = {
  packageJson: `{
  "name": "pnpm-12-project",
  "private": true,
  "packageManager": "${REPO_PACKAGE_MANAGER}",
  "dependencies": {
    "ms": "2.1.3"
  }
}
`,
  lockfile: `${ENV_DOCUMENT_WRITTEN_BY_PNPM_12_8_1}---\n${LOCKFILE_WRITTEN_BY_PNPM_10_AND_11}`
}

/** A project whose pnpm-lock.yaml pnpm 11.5.1 wrote. */
export const PNPM_11_PROJECT: ProjectFixture = {
  packageJson: `{
  "name": "pnpm-11-project",
  "private": true,
  "packageManager": "pnpm@11.5.1",
  "dependencies": {
    "ms": "2.1.3"
  }
}
`,
  lockfile: LOCKFILE_WRITTEN_BY_PNPM_10_AND_11
}

/** A project whose pnpm-lock.yaml pnpm 10.33.0 wrote. */
export const PNPM_10_PROJECT: ProjectFixture = {
  packageJson: `{
  "name": "pnpm-10-project",
  "private": true,
  "packageManager": "pnpm@10.33.0",
  "dependencies": {
    "ms": "2.1.3"
  }
}
`,
  lockfile: LOCKFILE_WRITTEN_BY_PNPM_10_AND_11
}

/**
 * PNPM_10_PROJECT with a config dependency in its pnpm-workspace.yaml, in
 * the form pnpm 10 keeps it there. pnpm 10.33.0's
 * `pnpm install --lockfile-only` installs it and writes the same lockfile.
 */
export const PNPM_10_CONFIG_PROJECT: ProjectFixture = {
  ...PNPM_10_PROJECT,
  workspace: `configDependencies:
  ms: "2.1.3+sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=="
`
}

/**
 * A project whose pnpm-lock.yaml pnpm 8.15.9 wrote, run directly with
 * `pnpm install --lockfile-only`: lockfile format 6.0, which pnpm 9 and
 * later cannot install from.
 */
export const PNPM_8_PROJECT: ProjectFixture = {
  packageJson: `{
  "name": "pnpm-8-project",
  "private": true,
  "packageManager": "pnpm@8.15.9",
  "dependencies": {
    "ms": "2.1.3"
  }
}
`,
  lockfile: `lockfileVersion: '6.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

dependencies:
  ms:
    specifier: 2.1.3
    version: 2.1.3

packages:

  /ms@2.1.3:
    resolution: {integrity: sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==}
    dev: false
`
}

/**
 * Some pnpm versions with npm's publish time and `dist.integrity`, copied
 * from https://registry.npmjs.org/pnpm, in the order npm published them.
 * 12.29.0 came first on 2026-12-10, then the backports 10.34.10 and
 * 11.29.1 later that day. 13.0.0-alpha.0 is the highest version here.
 */
export const PNPM_RELEASES: PnpmRelease[] = [
  {
    version: '11.5.1',
    published: new Date('2026-06-02T08:39:19.368Z'),
    integrity:
      'sha512-k/e1dCLqcGglcjW0wW62B2LraOHcI3IxmcxzkEPqm+LEFDJ0o5nYxt76KxF2Im2cocS2NILWIAwaj7qnjB0UhQ=='
  },
  {
    version: '12.9.0',
    published: new Date('2026-10-02T22:27:15.887Z'),
    integrity:
      'sha512-j2TvoLeSmGypiuVoeRvNdyKAfidMTwwdmFPGIRZJXFhBGduYdioqU0OxaE02G5rib90W1VFmbXY1NG0/roMN3Q=='
  },
  {
    version: '11.29.0',
    published: new Date('2026-11-22T13:58:03.882Z'),
    integrity:
      'sha512-2RP5s3zV/meABS6Al3Ttq7e9z2mm5tm4/Ts4vAUvqKfYkbbCAaOPtQSgf/zi5ejCYu9U+49X22LyLTU6MLyKlg=='
  },
  {
    version: '12.26.0',
    published: new Date('2026-12-02T00:39:58.908Z'),
    integrity:
      'sha512-W05eCOcD3LyL/gkedH0c9ws0Sdlto5E3sFDLSQTz6qTOPPnkX7CaMpCmTwPY6LNw+VuQ75qTf9APs5+DNINFqQ=='
  },
  {
    version: '12.27.0',
    published: new Date('2026-12-04T13:22:18.802Z'),
    integrity:
      'sha512-SaJ0zwzUs2dLTwPAifaGzXQ3CD019DkxRvkmLBs7t87eGHQ7hJtNKMSLaTlSWX6PWdoCEVxTFCtpHjjoUgiNBQ=='
  },
  {
    version: '12.28.0',
    published: new Date('2026-12-07T21:14:16.544Z'),
    integrity:
      'sha512-Hb5zvDuXWpKAPLWLXmXnYawi5gmQ5rxbXYm3PfYW7sdKruX4MpDd1ij+wpiP6Gn7+4gRf2iiyGxdElvatzITaQ=='
  },
  {
    version: '12.29.0',
    published: new Date('2026-12-10T00:47:55.497Z'),
    integrity:
      'sha512-3q6a4pKKUXx0tiL0aCmoYSZcAk2KJvCQDVUaiU8CaVG4w6i/oJzM2hUtNUra4p/eozZn9nrWsZwHlFClI5oocQ=='
  },
  {
    version: '10.34.10',
    published: new Date('2026-12-10T19:30:43.408Z'),
    integrity:
      'sha512-0/VP2B0ZRYbSINWus5ieYnqjzQrYomFiuuKkpuCkF41emQVtjTP2MDSwYz2pQsf1n4Q7q6Nxapg3qCbJqqAeSg=='
  },
  {
    version: '11.29.1',
    published: new Date('2026-12-10T19:51:31.893Z'),
    integrity:
      'sha512-wTrf2/a6mt25cUyk3JU4gZ1JwW7T8UL/HVCcJZ34JTePaISqbGc7DGfe1dCOfKXgUjk6TWOPcu85gUcpiYNscw=='
  },
  {
    version: '13.0.0-alpha.0',
    published: new Date('2026-12-11T14:57:25.064Z'),
    integrity:
      'sha512-nFptLwRsv9SLcwTxamwcQ2y/iV1urOUkkcDn5RMw0TK4olqaRm1oj28GhxmmvppEStzqM7ilrXRr8wer9vtbGw=='
  }
]

/**
 * The packument's `versions` entry for a version in PNPM_RELEASES, cut to
 * the fields these tests read or show.
 */
function versionEntry(version: string, shasum: string) {
  const { integrity } = PNPM_RELEASES.find(
    release => release.version === version
  ) as PnpmRelease
  return {
    name: 'pnpm',
    version,
    dist: {
      shasum,
      tarball: `https://registry.npmjs.org/pnpm/-/pnpm-${version}.tgz`,
      integrity
    }
  }
}

/**
 * https://registry.npmjs.org/pnpm, cut to PNPM_RELEASES' versions. The real
 * document is 5.8 MB with 1380 versions. Its `time` map has `created` and
 * `modified` beside the versions, and also the times of versions that were
 * unpublished and have no `versions` entry, such as 2.18.1.
 */
export const PNPM_PACKUMENT = {
  _id: 'pnpm',
  name: 'pnpm',
  'dist-tags': {
    latest: '12.29.0',
    'latest-10': '10.34.10',
    'latest-11': '11.29.1',
    'latest-12': '12.29.0',
    'next-13': '13.0.0-alpha.0'
  },
  versions: {
    '11.5.1': versionEntry(
      '11.5.1',
      '794262bb94f55d068a6337f1cdca0fb6d74567a6'
    ),
    '12.9.0': versionEntry(
      '12.9.0',
      '2726ec2bb2fea0676a2308479d0ea094a5866616'
    ),
    '11.29.0': versionEntry(
      '11.29.0',
      '030b6075c741e7dccb6ea1fcb2516cbecdb61885'
    ),
    '12.26.0': versionEntry(
      '12.26.0',
      '2f2ae4cedb67e2e472f4fb52a4394613e026315c'
    ),
    '12.27.0': versionEntry(
      '12.27.0',
      '49908701a2fd8f9d5bfc32807c3c0a246e33ff22'
    ),
    '12.28.0': versionEntry(
      '12.28.0',
      '771673e16a796022f385dd84217c980b8d698e5a'
    ),
    '12.29.0': versionEntry(
      '12.29.0',
      'bd9d69f2c0de5c887704a09e35400ec47f2f6a2a'
    ),
    '10.34.10': versionEntry(
      '10.34.10',
      '8218a6dfbfe0753e8a97592a48f6f877be25be47'
    ),
    '11.29.1': versionEntry(
      '11.29.1',
      '5c44c7245fa5f68bc63d41f91d297b41086ff771'
    ),
    '13.0.0-alpha.0': versionEntry(
      '13.0.0-alpha.0',
      '1a24a37f29c20b1d174b962d84d64daafee5a6c4'
    )
  },
  time: {
    created: '2013-03-08T23:25:56.611Z',
    modified: '2026-12-11T14:57:25.329Z',
    '2.18.1': '2018-11-10T13:20:19.798Z',
    '11.5.1': '2026-06-02T08:39:19.368Z',
    '12.9.0': '2026-10-02T22:27:15.887Z',
    '11.29.0': '2026-11-22T13:58:03.882Z',
    '12.26.0': '2026-12-02T00:39:58.908Z',
    '12.27.0': '2026-12-04T13:22:18.802Z',
    '12.28.0': '2026-12-07T21:14:16.544Z',
    '12.29.0': '2026-12-10T00:47:55.497Z',
    '10.34.10': '2026-12-10T19:30:43.408Z',
    '11.29.1': '2026-12-10T19:51:31.893Z',
    '13.0.0-alpha.0': '2026-12-11T14:57:25.064Z'
  }
}

/**
 * A pnpm-lock.yaml whose env document pins pnpm `version`, cut to its
 * `packageManagerDependencies` entry, followed by MAIN_DOCUMENT.
 */
export const lockfilePinning = (version: string) => `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: ${version}
        version: ${version}

---
${MAIN_DOCUMENT}`

/** A Dependabot config whose root npm entry sets no commit-message prefix. */
export const DEPENDABOT_CONFIG = `version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
`

/** A root Dockerfile whose `ARG PNPM_VERSION` default an npm install reads. */
const rootDockerfile = (version: string) => `FROM node:24-slim
ARG PNPM_VERSION=${version}
RUN npm install -g pnpm@\${PNPM_VERSION}
`

const apiDockerfile = (version: string) => `FROM node:24-slim
RUN npm install -g pnpm@${version}
COPY . /app
`

const ciDockerfile = (version: string) => `FROM node:24-slim AS build
RUN npm install --global pnpm@${version} --ignore-scripts
RUN pnpm install --frozen-lockfile
`

const formatWorkflow = (version: string) => `name: Format
on: [pull_request]
jobs:
  format:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
        with:
          version: '${version}'
      - run: pnpm run fmt:check
`

const setupAction = (version: string) => `name: Set up
description: Installs pnpm and the dependencies
runs:
  using: composite
  steps:
    - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
      with:
        version: ${version}
    - run: pnpm install --frozen-lockfile
      shell: bash
`

/**
 * A repository with every kind of pin below pnpm 12.17.0, as repoFiles.ts
 * reads it: each candidate file's committed content by path. A is 12.8.1,
 * from packageManager, though Dockerfile pins are older. Beside the pins are
 * a Dockerfile already at 12.17.0, a Dockerfile that takes the version from
 * a build variable, a workflow whose pnpm/action-setup has no `version:`,
 * and a Dependabot config.
 */
export const EVERY_KIND_FILES: ReadonlyMap<string, string> = new Map([
  ['package.json', PACKAGE_JSON_12_8_1],
  ['pnpm-lock.yaml', LOCKFILE_12_8_1],
  ['Dockerfile', rootDockerfile('11.5.1')],
  ['docker/api.Dockerfile', apiDockerfile('10.33.0')],
  ['a/b/Dockerfile.ci', ciDockerfile('11.1.2')],
  ['infra/Dockerfile', 'FROM node:24-slim\nARG PNPM_VERSION=12.17.0\n'],
  [
    'docker/e2e.Dockerfile',
    'FROM node:24-slim\nARG pnpm_version\nRUN npm install -g pnpm@${pnpm_version}\n'
  ],
  ['.github/workflows/format.yml', formatWorkflow('10.32.1')],
  [
    '.github/workflows/test.yml',
    `name: Test
on: [pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0
      - run: pnpm test
`
  ],
  ['tools/setup/action.yml', setupAction('12.8.1')],
  ['.github/dependabot.yml', DEPENDABOT_CONFIG]
])

/**
 * The files of EVERY_KIND_FILES that hold a pin below 12.17.0, with every
 * pin at 12.17.0. pnpm-lock.yaml is the one pnpm 12.17.0 writes for itself.
 */
export const EVERY_KIND_FILES_AT_12_17_0: ReadonlyMap<string, string> = new Map(
  [
    ['package.json', PACKAGE_JSON_12_17_0],
    ['pnpm-lock.yaml', LOCKFILE_12_17_0],
    ['Dockerfile', rootDockerfile('12.17.0')],
    ['docker/api.Dockerfile', apiDockerfile('12.17.0')],
    ['a/b/Dockerfile.ci', ciDockerfile('12.17.0')],
    ['.github/workflows/format.yml', formatWorkflow('12.17.0')],
    ['tools/setup/action.yml', setupAction('12.17.0')]
  ]
)

/**
 * GitHub's refusal to write `.github/workflows/format.yml` with a token that
 * cannot change workflows: a GitHub App token such as the default
 * `GITHUB_TOKEN`, and a personal access token without `workflow` scope.
 *
 * Stand-ins, not yet recorded: this is GitHub's wording when a push changes a
 * workflow, and the status is a guess. Before merge, replace both with the
 * status and message GitHub returns when the default `GITHUB_TOKEN`, and a
 * personal access token without `workflow` scope, write a change to a
 * workflow through the Git Data API (createTree, createCommit, createRef or
 * updateRef) in a scratch repository, and name that run here.
 */
export const WORKFLOW_REFUSALS = {
  'GitHub App token':
    'refusing to allow a GitHub App to create or update workflow `.github/workflows/format.yml` without `workflows` permission',
  'personal access token':
    'refusing to allow a Personal Access Token to create or update workflow `.github/workflows/format.yml` without `workflow` scope'
} as const

/** The status of WORKFLOW_REFUSALS: a stand-in, as they are. */
export const WORKFLOW_REFUSAL_STATUS = 422

/**
 * The error Octokit throws when GitHub answers `status` with `message` from
 * the endpoint documented at `documentationUrl`.
 */
export const httpError = (
  status: number,
  message: string,
  documentationUrl: string
) =>
  Object.assign(new Error(`${message} - ${documentationUrl}`), {
    name: 'HttpError',
    status,
    response: {
      status,
      data: {
        message,
        documentation_url: documentationUrl,
        status: String(status)
      }
    }
  })
