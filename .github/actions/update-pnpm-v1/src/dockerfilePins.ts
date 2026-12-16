import type { Pin } from './types'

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

/**
 * A pnpm pin in a Dockerfile: the text before the version (with `ARG`
 * captured when it is an `ARG PNPM_VERSION=` default, quoted or not, rather
 * than an `npm install|i … pnpm@` command), then the version. The command
 * needs `-g` or `--global` anywhere in it, other words may come before and
 * after `install` and `pnpm@`, and its words may be split by `\` line
 * continuations.
 */
const PINS = new RegExp(
  String.raw`(^[ \t]*(ARG)[ \t]+PNPM_VERSION=["']?|\bnpm(?=(?:${GAP}${WORD})*?${GAP}(?:-g|--global)(?![^\s\\;&|]))(?:${GAP}${WORD})*?${GAP}(?:install|i)(?:${GAP}${WORD})*?${GAP}pnpm@)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)`,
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

/**
 * Finds the pnpm pins in a Dockerfile: `ARG PNPM_VERSION=<version>`
 * defaults and global `npm install pnpm@<version>` commands. Versions taken
 * from a variable, an ARG with no default, and comment lines are not pins.
 */
export function findDockerfilePins(path: string, content: string): Pin[] {
  // Blanks comment lines, keeping every offset, so no match starts on one,
  // and a continuation goes on past them, as Docker's does.
  const commands = content.replace(COMMENT, line => ' '.repeat(line.length))
  return [...commands.matchAll(PINS)].map(match => {
    const [, before, arg, version] = match
    const start = match.index + before.length
    return {
      path,
      kind: arg ? 'dockerfileArg' : 'npmInstall',
      version,
      start,
      end: start + version.length
    }
  })
}
