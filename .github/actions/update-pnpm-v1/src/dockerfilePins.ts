import type { Pin, PinKind } from './types'

/** A path whose file name is `Dockerfile`, `*.Dockerfile` or `Dockerfile.*`. */
const DOCKERFILE = /(?:^|\/)(?:Dockerfile|[^/]+\.Dockerfile|Dockerfile\.[^/]+)$/

/**
 * What separates two words of a command: blanks, or a `\` line continuation,
 * which, as Docker's does, may have blanks after the `\` and goes on past
 * the blank lines that blanked comment lines leave.
 */
const GAP = /(?:[ \t]|\\[ \t]*\r?\n(?:[ \t]*\r?\n)*)+/.source

/** A word of the same command: not a comment, and no `\`, `;`, `&` or `|`. */
const WORD = /[^\s\\;&|#][^\s\\;&|]*/.source

/** A literal pnpm version. */
const VERSION = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.source

/**
 * An `ARG PNPM_VERSION=` default: the text before the version, with its
 * opening quote if it has one, then the version. The closing quote must
 * match, and the default must end there, at a blank or the end of the line,
 * so `10.33.0${PNPM_SUFFIX}` is not a literal version.
 */
const ARG_PIN = new RegExp(
  String.raw`(^[ \t]*ARG[ \t]+PNPM_VERSION=(["']?))(${VERSION})\2(?=${GAP}|$)`,
  'gm'
)

/**
 * A global `npm install|i … pnpm@<version>` command: the text before the
 * version, with the argument's opening quote if it has one, then the
 * version. The command needs `-g` or `--global` anywhere in it, other words
 * may come before and after `install` and `pnpm@`, and its words may be
 * split by `\` line continuations. The closing quote must match, and the
 * argument must end there, at a blank, `;`, `&`, `|` or the end of the
 * line, so `pnpm@10.33.0${PNPM_SUFFIX}` is not a literal version.
 */
const NPM_PIN = new RegExp(
  String.raw`(\bnpm(?=(?:${GAP}${WORD})*?${GAP}(?:-g|--global)(?![^\s\\;&|]))(?:${GAP}${WORD})*?${GAP}(?:install|i)(?:${GAP}${WORD})*?${GAP}(["']?)pnpm@)(${VERSION})\2(?=${GAP}|[;&|]|$)`,
  'gm'
)

/**
 * A comment line, which Docker drops before it joins `\` continuations, so
 * a `\` at its end continues nothing.
 */
const COMMENT = /^[ \t]*#.*$/gm

/**
 * Whether `path` names a Dockerfile: a file named `Dockerfile`,
 * `*.Dockerfile` or `Dockerfile.*`, at any depth.
 */
export function isDockerfile(path: string): boolean {
  return DOCKERFILE.test(path)
}

/** The pins of one `kind` that `pattern` finds in `commands`. */
function pinsOf(
  path: string,
  commands: string,
  pattern: RegExp,
  kind: PinKind
): Pin[] {
  return [...commands.matchAll(pattern)].map(match => {
    const [, before, , version] = match
    const start = match.index + before.length
    return { path, kind, version, start, end: start + version.length }
  })
}

/**
 * Finds the pnpm pins in a Dockerfile: `ARG PNPM_VERSION=<version>`
 * defaults and global `npm install pnpm@<version>` commands, quoted or not,
 * in the order they appear. Versions taken from a variable or with one after
 * them, an ARG with no default, and comment lines are not pins.
 */
export function findDockerfilePins(path: string, content: string): Pin[] {
  // Blanks comment lines, keeping every offset, so no match starts on one,
  // and a continuation goes on past them, as Docker's does.
  const commands = content.replace(COMMENT, line => ' '.repeat(line.length))
  return [
    ...pinsOf(path, commands, ARG_PIN, 'dockerfileArg'),
    ...pinsOf(path, commands, NPM_PIN, 'npmInstall')
  ].sort((a, b) => a.start - b.start)
}
