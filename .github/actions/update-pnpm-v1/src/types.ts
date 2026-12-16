import type * as core from '@actions/core'
import type * as github from '@actions/github'

/** The parts of `@actions/core` that run.ts uses. */
export type Core = Pick<
  typeof core,
  'getInput' | 'getBooleanInput' | 'info' | 'warning' | 'setFailed'
>

/** The parts of `@actions/github` that run.ts uses. */
export type GitHub = Pick<typeof github, 'context' | 'getOctokit'>

/**
 * The kinds of pnpm pin the action finds: the root package.json's
 * `packageManager`, a Dockerfile's `ARG PNPM_VERSION=<version>` default, an
 * `npm install -g|--global pnpm@<version>` line, and a literal `version:` on
 * a `pnpm/action-setup` step.
 */
export type PinKind =
  'packageManager' | 'dockerfileArg' | 'npmInstall' | 'actionSetup'

/** A committed file's mode: a regular file, or an executable one. */
export type FileMode = '100644' | '100755'

/** A literal pnpm version found in one of the repository's files. */
export interface Pin {
  /** The file's path, relative to the repository root. */
  path: string
  kind: PinKind
  /** The pinned version, without any `+sha512.<hash>` suffix. */
  version: string
  /** Where `version` starts in the file's content. */
  start: number
  /**
   * Where `version` ends. `content.slice(start, end)` is `version`, or, in a
   * double-quoted YAML scalar, the escapes that spell it, such as
   * `10.32.\x31`.
   */
  end: number
}
