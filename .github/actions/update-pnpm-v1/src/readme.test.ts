import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parse, parseDocument } from 'yaml'

const ACTION_DIR = path.resolve(import.meta.dirname, '..')
const README = readFileSync(path.join(ACTION_DIR, 'README.md'), 'utf8')
const ACTION = parse(
  readFileSync(path.join(ACTION_DIR, 'action.yml'), 'utf8')
) as { inputs: Record<string, unknown> }

/** How callers use the action, in the form the repository's README gives. */
const USES = 'dequelabs/axe-api-team-public/.github/actions/update-pnpm-v1@main'
const TRIGGERING_A_WORKFLOW_FROM_A_WORKFLOW =
  'https://docs.github.com/en/actions/using-workflows/triggering-a-workflow#triggering-a-workflow-from-a-workflow'
const GITHUB_TOKEN_PERMISSIONS =
  'https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions'

/**
 * The SHA-256, as hex, of each private dequelabs repository name, lowercased.
 * Only the hashes are kept, so this file names none of those repositories.
 */
const PRIVATE_REPOSITORY_HASHES = new Set([
  '9e23ee6dee2ba4f8c6e506a10656637e7f774b771eeaa484cd2491fed8c1444b',
  'd9cd79c00c7648fd8c288e0b334a0250799e378367955af6d0f29db3f7dfca4b',
  'fb2567f57d835fe7399bf6931e7b40520b098ac053eb26430ecc7fa5d7cbfaf1',
  '5f6e3687d6aa10c8272b590d6faf2760e995c63699afaaff248e720f58615bb1'
])

/** A word that says something is not so: no, not, never, cannot, doesn't. */
const NEGATION = /\b(?:no|not|never|cannot)\b|n't\b/i

interface Line {
  text: string
  /** Whether the line is a fence or inside a fenced code block. */
  fenced: boolean
}

/** The README's lines, each marked as fenced code or not. */
function markdownLines(markdown: string): Line[] {
  let fenced = false
  return markdown.split(/\r?\n/).map(text => {
    if (/^\s*(?:```|~~~)/.test(text)) {
      fenced = !fenced
      return { text, fenced: true }
    }
    return { text, fenced }
  })
}

const LINES = markdownLines(README)

/** The text of each level-2 heading. */
function headings(): string[] {
  return LINES.filter(line => !line.fenced && /^##\s/.test(line.text)).map(
    line => line.text.replace(/^##\s+/, '').trim()
  )
}

/**
 * The lines of the first level-2 section whose heading matches `heading`, up
 * to the next level-1 or level-2 heading.
 */
function section(heading: RegExp): Line[] {
  const start = LINES.findIndex(
    line =>
      !line.fenced &&
      /^##\s/.test(line.text) &&
      heading.test(line.text.replace(/^##\s+/, '').trim())
  )
  if (start === -1) {
    return []
  }
  const end = LINES.findIndex(
    (line, index) =>
      index > start && !line.fenced && /^#{1,2}\s/.test(line.text)
  )
  return LINES.slice(start + 1, end === -1 ? undefined : end)
}

/**
 * The README's prose as sentences. Fenced code is left out. Each heading,
 * table row and list item starts a new unit, a blank line ends one, and a unit
 * splits after `.`, `!` or `?` followed by white space (not after e.g. or i.e.).
 */
function sentences(): string[] {
  const units: string[][] = []
  let unit: string[] | null = null
  for (const { text, fenced } of LINES) {
    if (fenced || text.trim() === '') {
      unit = null
      continue
    }
    if (unit === null || /^\s*(?:[|#]|[-*+]\s|\d+[.)]\s)/.test(text)) {
      unit = []
      units.push(unit)
    }
    unit.push(text.replace(/^\s*>\s?/, '').trim())
  }
  return units.flatMap(lines =>
    lines.join(' ').split(/(?<!\be\.g\.|\bi\.e\.)(?<=[.!?])\s+/)
  )
}

/** The first sentence that `matches` accepts, or undefined. */
function sentenceWhere(matches: (sentence: string) => boolean) {
  return sentences().find(matches)
}

/** The first column of each body row of the section's table. */
function firstColumn(lines: Line[]): string[] {
  const rows = lines.filter(
    line => !line.fenced && line.text.trim().startsWith('|')
  )
  return rows
    .slice(1)
    .filter(row => !/^\|?[\s:|-]+$/.test(row.text.trim()))
    .map(row => row.text.trim().split('|')[1].replace(/`/g, '').trim())
}

/** The contents of each ```yaml or ```yml block among `lines`. */
function yamlBlocks(lines: Line[]): string[] {
  const blocks: string[] = []
  let block: string[] | null = null
  for (const { text } of lines) {
    if (block === null) {
      if (/^\s*```\s*ya?ml\s*$/i.test(text)) {
        block = []
      }
    } else if (/^\s*```\s*$/.test(text)) {
      blocks.push(block.join('\n'))
      block = null
    } else {
      block.push(text)
    }
  }
  return blocks
}

interface Step {
  uses?: unknown
  with?: Record<string, unknown>
}

interface Workflow {
  on?: unknown
  jobs?: Record<string, { steps?: Step[] }>
}

/**
 * The example caller workflow: the first YAML block in the usage section that
 * has `jobs`. Fails unless there is one and it parses without errors.
 */
function exampleWorkflow(): Workflow {
  const documents = yamlBlocks(section(/^(?:example\s+)?usage\b/i)).map(block =>
    parseDocument(block)
  )
  const example = documents.find(document => document.has('jobs'))
  assert.ok(
    example,
    'the usage section has a ```yaml example workflow with jobs'
  )
  assert.deepEqual(
    example.errors.map(error => error.message),
    [],
    'the example workflow parses'
  )
  return example.toJS() as Workflow
}

/** The job that runs the action, and the action's step in it. */
function actionStep(workflow: Workflow): { steps: Step[]; step: Step } {
  for (const job of Object.values(workflow.jobs ?? {})) {
    const steps = job.steps ?? []
    const step = steps.find(
      step =>
        typeof step.uses === 'string' && step.uses.includes('/update-pnpm-v1@')
    )
    if (step) {
      return { steps, step }
    }
  }
  assert.fail('a step in the example workflow uses update-pnpm-v1')
}

function sha256(word: string): string {
  return createHash('sha256').update(word).digest('hex')
}

describe('README.md', () => {
  it('has a description before its first section, and inputs, permissions and usage sections', () => {
    const firstSection = LINES.findIndex(
      line => !line.fenced && /^##\s/.test(line.text)
    )
    const description = LINES.slice(
      0,
      firstSection === -1 ? undefined : firstSection
    ).filter(
      line =>
        !line.fenced &&
        /[A-Za-z]/.test(line.text) &&
        !/^\s*[#|]/.test(line.text)
    )
    assert.ok(
      description.length > 0,
      'prose describes the action before the first ## section'
    )
    const sections = headings()
    for (const [name, heading] of [
      ['inputs', /^inputs\b/i],
      ['permissions', /^permissions\b/i],
      ['usage', /^(?:example\s+)?usage\b/i]
    ] as const) {
      assert.ok(
        sections.some(text => heading.test(text)),
        `has a ## ${name} section (found: ${JSON.stringify(sections)})`
      )
    }
  })

  it('lists every input action.yml declares in its inputs table, and no input action.yml does not declare', () => {
    const declared = Object.keys(ACTION.inputs).sort()
    assert.ok(declared.length > 0, 'action.yml declares inputs')
    const listed = firstColumn(section(/^inputs\b/i))
    for (const input of declared) {
      assert.ok(
        listed.includes(input),
        `the inputs table lists ${input} (listed: ${JSON.stringify(listed)})`
      )
    }
    assert.deepEqual(
      [...listed].sort(),
      declared,
      'the inputs table lists only the inputs action.yml declares'
    )
  })

  it('lists contents: write and pull-requests: write for the default GITHUB_TOKEN in its permissions section', () => {
    const permissions = section(/^permissions\b/i)
      .filter(line => !line.fenced)
      .map(line => line.text)
      .join('\n')
    assert.match(permissions, /contents: write/)
    assert.match(permissions, /pull-requests: write/)
    assert.match(permissions, /GITHUB_TOKEN|default token/i)
  })

  it('has an example workflow that parses and runs on schedule and on workflow_dispatch', () => {
    const workflow = exampleWorkflow()
    assert.ok(
      typeof workflow.on === 'object' && workflow.on !== null,
      'the example workflow maps its `on` triggers'
    )
    const triggers = Object.keys(workflow.on)
    assert.ok(triggers.includes('schedule'), 'runs on schedule')
    assert.ok(
      triggers.includes('workflow_dispatch'),
      'runs on workflow_dispatch'
    )
  })

  it('sets ignore-release-age to true on workflow_dispatch only, in the example workflow', () => {
    const { step } = actionStep(exampleWorkflow())
    const override = step.with?.['ignore-release-age']
    assert.equal(typeof override, 'string', 'the step sets ignore-release-age')
    assert.match(
      String(override),
      /^\$\{\{\s*(?:github\.event_name\s*==\s*'workflow_dispatch'|'workflow_dispatch'\s*==\s*github\.event_name)\s*\}\}$/
    )
  })

  it('runs actions/checkout before the action, and has no pnpm/action-setup step, in the example workflow', () => {
    const workflow = exampleWorkflow()
    const { steps, step } = actionStep(workflow)
    const checkout = steps.findIndex(
      step =>
        typeof step.uses === 'string' &&
        step.uses.startsWith('actions/checkout@')
    )
    assert.ok(checkout !== -1, 'the job runs actions/checkout')
    assert.ok(
      checkout < steps.indexOf(step),
      'actions/checkout runs before the action'
    )
    const setupSteps = Object.values(workflow.jobs ?? {})
      .flatMap(job => job.steps ?? [])
      .filter(
        step =>
          typeof step.uses === 'string' &&
          step.uses.startsWith('pnpm/action-setup')
      )
    assert.deepEqual(setupSteps, [], 'no step uses pnpm/action-setup')
  })

  it(`uses the action as ${USES} in the example workflow`, () => {
    const { step } = actionStep(exampleWorkflow())
    assert.equal(step.uses, USES)
  })

  it("says, in one sentence linking GitHub's Triggering a workflow from a workflow, that a pull request opened with the default GITHUB_TOKEN gets no CI", () => {
    const sentence = sentenceWhere(sentence =>
      sentence.includes(TRIGGERING_A_WORKFLOW_FROM_A_WORKFLOW)
    )
    assert.ok(
      sentence,
      `a sentence links ${TRIGGERING_A_WORKFLOW_FROM_A_WORKFLOW}`
    )
    assert.match(sentence, /GITHUB_TOKEN/)
    assert.match(sentence, /\bCI\b/)
    assert.match(sentence, NEGATION)
  })

  it('says changing .github/workflows/ needs a PAT with `workflow` scope or an App token with `workflows: write`', () => {
    const sentence = sentenceWhere(
      sentence =>
        sentence.includes('.github/workflows/') &&
        sentence.includes('workflows: write')
    )
    assert.ok(
      sentence,
      'a sentence names .github/workflows/ and `workflows: write`'
    )
    assert.match(sentence, /\bPAT\b|personal access token/i)
    assert.match(sentence, /`?\bworkflow\b`? scope/)
    assert.match(sentence, /\bApp\b/)
  })

  it("links GitHub's list of GITHUB_TOKEN permissions to show the default token cannot have the workflows permission", () => {
    const sentence = sentenceWhere(sentence =>
      sentence.includes(GITHUB_TOKEN_PERMISSIONS)
    )
    assert.ok(sentence, `a sentence links ${GITHUB_TOKEN_PERMISSIONS}`)
    assert.match(sentence, /GITHUB_TOKEN/)
    assert.match(sentence, NEGATION)
  })

  it('says repositories whose pnpm the base-image repin sets must not adopt this action, because the repin sets the version in the image and moves a repository ahead of it back', () => {
    const phrases = [
      'base-image repin',
      'must not adopt this action',
      'version in the image',
      'moved back'
    ]
    const sentence = sentenceWhere(sentence =>
      phrases.every(phrase => sentence.toLowerCase().includes(phrase))
    )
    assert.ok(sentence, `one sentence says each of ${JSON.stringify(phrases)}`)
  })

  it('names no dequelabs repository other than axe-api-team-public', () => {
    const named = [...README.matchAll(/dequelabs\/([A-Za-z0-9._-]+)/gi)].map(
      ([, repo]) => repo.toLowerCase().replace(/^[._-]+|[._-]+$/g, '')
    )
    assert.ok(named.length > 0, 'the README names a dequelabs/<repo>')
    assert.deepEqual([...new Set(named)], ['axe-api-team-public'])
  })

  it('names no private dequelabs repository, with or without the dequelabs/ prefix', () => {
    const words = README.toLowerCase()
      .split(/[^a-z0-9._-]+/)
      .filter(word => word !== '')
    assert.ok(words.length > 0, 'the README has words to check')
    const named = words.filter(
      word =>
        PRIVATE_REPOSITORY_HASHES.has(sha256(word)) ||
        PRIVATE_REPOSITORY_HASHES.has(
          sha256(word.replace(/^[._-]+|[._-]+$/g, ''))
        )
    )
    assert.deepEqual(named, [], 'no word is a private repository name')
  })
})
