import semver from 'semver'
import { findActionSetupPins, isWorkflowOrAction } from './actionSetupPins'
import { findDockerfilePins, isDockerfile } from './dockerfilePins'
import { findPackageManagerPin, rewritePackageManager } from './packageManager'
import { lockfilePnpm } from './pnpmLockfile'
import type { Pin } from './types'

export interface PinPlanOptions {
  /** The repository's candidate files at the default-branch head: content by path from the root. */
  files: ReadonlyMap<string, string>
  /** B: the version every pin below it moves to. */
  version: string
  /** B's `dist.integrity` on the npm registry, for the `packageManager` hash. */
  integrity: string
  /**
   * The lockfile step: given the root package.json as it will be committed,
   * returns the pnpm-lock.yaml pnpm B wrote.
   */
  updateLockfile: (packageJson: string) => Promise<string>
}

export interface PinPlan {
  /**
   * The version the title says pnpm moves from: A, or the lowest version the
   * plan moves when `packageManager` is not below B. null when the plan
   * moves nothing.
   */
  from: string | null
  /** Every pin found, whether it is below, at or above B. */
  pins: Pin[]
  /** The files the pull request changes, with their new content, by path. */
  files: Map<string, string>
}

/** The pins in a Dockerfile, a workflow or an action.yml. */
function findFilePins(path: string, content: string): Pin[] {
  if (isDockerfile(path)) {
    return findDockerfilePins(path, content)
  }
  return isWorkflowOrAction(path) ? findActionSetupPins(path, content) : []
}

/**
 * Every pin in the repository's files: the root package.json's
 * `packageManager` pin among them, and pnpm-lock.yaml's
 * `packageManagerDependencies` version, which is not a Pin. A, the current
 * version, leaves pnpm-lock.yaml's version out: without a `packageManager`
 * pin the action cannot move it, and with one A is that pin.
 */
function scan(files: ReadonlyMap<string, string>) {
  const packageJson = files.get('package.json') ?? ''
  const packageManager = findPackageManagerPin('package.json', packageJson)
  const pins = [
    packageManager,
    ...[...files].flatMap(([path, content]) => findFilePins(path, content))
  ].filter(pin => pin !== null)
  const lockfile = lockfilePnpm(files.get('pnpm-lock.yaml') ?? '') ?? null
  return {
    packageJson,
    packageManager,
    pins,
    lockfile,
    current: packageManager?.version ?? lowest(pins.map(pin => pin.version))
  }
}

/** The lowest version by semver, or null when there is none. */
function lowest(versions: (string | null)[]): string | null {
  return semver.sort(versions.filter(version => version !== null))[0] ?? null
}

/** Moves each of a file's `pins` to `version`, changing only their characters. */
export function movePins(
  content: string,
  pins: Pin[],
  version: string
): string {
  return pins.reduceRight(
    (text, { start, end }) => text.slice(0, start) + version + text.slice(end),
    content
  )
}

/**
 * A: the root package.json's `packageManager` pnpm version or, when it has
 * none, the lowest pin. Returns null when the repository has no pin.
 */
export function currentVersion(
  files: ReadonlyMap<string, string>
): string | null {
  return scan(files).current
}

/**
 * Plans the pull request's edits: moves every pin below B to B, leaves pins
 * at or above B alone, and runs the lockfile step only when there is a
 * pnpm-lock.yaml and a `packageManager` pin that is not above B, and that pin
 * or pnpm-lock.yaml's is below B. A lockfile the step returns unchanged is
 * not planned.
 */
export default async function planPins({
  files,
  version,
  integrity,
  updateLockfile
}: PinPlanOptions): Promise<PinPlan> {
  const { packageJson, packageManager, pins, lockfile, current } = scan(files)
  const below = (pinned: string | null) =>
    pinned !== null && semver.lt(pinned, version)
  const moved = pins.filter(pin => below(pin.version))

  const planned = new Map<string, string>()
  for (const [path, content] of files) {
    const filePins = moved.filter(pin => pin.path === path)
    if (filePins.length > 0) {
      planned.set(
        path,
        path === 'package.json'
          ? rewritePackageManager(content, version, integrity)
          : movePins(content, filePins, version)
      )
    }
  }

  const committed = files.get('pnpm-lock.yaml')
  if (
    committed !== undefined &&
    packageManager !== null &&
    !semver.gt(packageManager.version, version) &&
    (below(packageManager.version) || below(lockfile))
  ) {
    const updated = await updateLockfile(
      planned.get('package.json') ?? packageJson
    )
    if (updated !== committed) {
      planned.set('pnpm-lock.yaml', updated)
    }
  }

  const movedVersions = [
    ...moved.map(pin => pin.version),
    planned.has('pnpm-lock.yaml') ? lockfile : null
  ]
  return {
    from: below(current) ? current : lowest(movedVersions),
    pins,
    files: planned
  }
}
