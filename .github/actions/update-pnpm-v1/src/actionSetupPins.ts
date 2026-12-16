import { isMap, isScalar, isSeq, parseDocument, Scalar } from 'yaml'
import type { Document, Range } from 'yaml'
import type { Pin } from './types'

/** A literal version: the whole value, so `${{ … }}` and ranges are not. */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** A workflow, or an action's metadata file at any depth. */
const WORKFLOW_OR_ACTION =
  /^\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)action\.ya?ml$/

/**
 * Whether `path` names a file that may hold `pnpm/action-setup` steps: a
 * workflow in `.github/workflows/`, or an `action.yml` or `action.yaml` at
 * any depth.
 */
export function isWorkflowOrAction(path: string): boolean {
  return WORKFLOW_OR_ACTION.test(path)
}

/**
 * The steps GitHub runs from a file: every job's steps in a workflow, or the
 * steps of a composite action. Other actions' steps never run.
 */
function stepsOf(document: Document): unknown[] {
  const lists =
    document.getIn(['runs', 'using']) === 'composite'
      ? [document.getIn(['runs', 'steps'])]
      : [document.get('jobs')]
          .filter(isMap)
          .flatMap(jobs => jobs.items.map(job => job.value))
          .filter(isMap)
          .map(job => job.get('steps'))
  return lists.filter(isSeq).flatMap(steps => steps.items)
}

/**
 * The scalar styles whose range is the version, or the version in quotes. A
 * block scalar's range starts at its `|` or `>` header, so it is not a pin.
 */
const INLINE_STYLES = new Set<unknown>([
  Scalar.PLAIN,
  Scalar.QUOTE_SINGLE,
  Scalar.QUOTE_DOUBLE
])

/** Where each literal `pnpm/action-setup` `version:` sits in `content`. */
function versionRanges(content: string): Omit<Pin, 'path' | 'kind'>[] {
  return stepsOf(parseDocument(content))
    .filter(isMap)
    .filter(step => String(step.get('uses')).startsWith('pnpm/action-setup@'))
    .map(step => step.getIn(['with', 'version'], true))
    .filter(isScalar)
    .filter(node => INLINE_STYLES.has(node.type))
    .filter(node => VERSION.test(String(node.value)))
    .map(node => {
      // A quoted scalar's range runs from its opening quote to just past its
      // closing one. The text between them may spell the version with
      // escapes, such as `"10.32.\x31"`, so it is longer than the version.
      const [open, close] = node.range as Range
      const quote = node.type === Scalar.PLAIN ? 0 : 1
      return {
        version: String(node.value),
        start: open + quote,
        end: close - quote
      }
    })
}

/**
 * Finds the literal `version:` inputs on `pnpm/action-setup` steps in a
 * workflow or a composite action's action.yml. A step with no `version:`,
 * a `${{ … }}` version, another action's `version:` and the steps of a
 * non-composite action are not pins.
 */
export function findActionSetupPins(path: string, content: string): Pin[] {
  return versionRanges(content).map(range => ({
    path,
    kind: 'actionSetup',
    ...range
  }))
}
