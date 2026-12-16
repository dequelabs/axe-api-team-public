import { parse } from 'yaml'

/** The team standard prefix, used when the root npm entry sets none. */
const DEFAULT_PREFIX = 'chore'

/** The parts of a Dependabot `updates` entry that the prefix depends on. */
interface DependabotUpdate {
  'package-ecosystem': string
  directory?: string
  directories?: string[]
  'commit-message'?: { prefix?: string }
}

/** Whether a Dependabot `updates` entry is the npm entry for the repository root. */
const isRootNpm = (update: DependabotUpdate) =>
  update['package-ecosystem'] === 'npm' &&
  (update.directory === '/' || (update.directories ?? []).includes('/'))

/**
 * The prefix of the pull request's title and commit message, as Dependabot
 * writes it: `commit-message.prefix` on the `npm` entry for the repository
 * root in `.github/dependabot.yml` or `.github/dependabot.yaml`, or `chore`
 * when that entry sets none or there is no Dependabot config. A colon follows
 * the prefix only when it ends with a letter, digit, `)` or `]`.
 *
 * @param files the repository's files: content by path from the root
 */
export default function commitPrefix(
  files: ReadonlyMap<string, string>
): string {
  const config =
    files.get('.github/dependabot.yml') ?? files.get('.github/dependabot.yaml')
  // An empty or comment-only config parses to null.
  const updates: DependabotUpdate[] =
    config === undefined ? [] : (parse(config)?.updates ?? [])
  const prefix =
    updates.find(isRootNpm)?.['commit-message']?.prefix ?? DEFAULT_PREFIX
  // Dependabot "inserts a colon after the prefix ... when the value ends
  // with a letter, number, closing parenthesis, or closing bracket."
  return /[A-Za-z0-9)\]]$/.test(prefix) ? `${prefix}:` : prefix
}
