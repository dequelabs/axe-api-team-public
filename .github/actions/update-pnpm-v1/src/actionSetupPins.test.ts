import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import { findActionSetupPins } from './actionSetupPins.ts'
import { movePins } from './pins.ts'
import type { Pin } from './types.ts'

/** B, the version the pins move to. */
const B = '12.27.0'

/** Moves every pin findActionSetupPins reports in `content` to B, as pins.ts does. */
const movedToB = (content: string, version: string) =>
  movePins(content, findActionSetupPins(WORKFLOW, content), version)

const ACTION_SETUP =
  'pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0'

const WORKFLOW = '.github/workflows/format.yml'
const COMPOSITE_ACTION = '.github/actions/install/action.yml'

const indent = (prefix: string, lines: string[]) =>
  lines.map(line => `${prefix}${line}`)

/** A pnpm/action-setup step with `version: <scalar>`, `uses:` first. */
const usesFirst = (scalar: string) => [
  '- name: Install pnpm',
  `  uses: ${ACTION_SETUP}`,
  '  with:',
  `    version: ${scalar}`
]

/** The same step with `with:` listed before `uses:`. */
const withFirst = (scalar: string) => [
  '- name: Install pnpm',
  '  with:',
  `    version: ${scalar}`,
  `  uses: ${ACTION_SETUP}`
]

/**
 * A workflow whose job runs `step`. Its other steps must never change,
 * including another action's `version: '10.32.1'`.
 */
function workflow(step: string[]): string {
  return [
    'name: Format',
    '',
    'on:',
    '  pull_request:',
    '  push:',
    '    branches: [main]',
    '',
    'jobs:',
    '  format:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...indent('      ', [
      '- uses: actions/checkout@v5',
      ...step,
      '- uses: example-org/setup-tool@v1',
      '  with:',
      "    version: '10.32.1'",
      '- run: pnpm install --frozen-lockfile',
      '- run: pnpm run fmt:check'
    ]),
    ''
  ].join('\n')
}

/**
 * A composite action's action.yml whose steps include `step`. Its other
 * steps must never change, including another action's `version: '10.32.1'`.
 */
function compositeAction(step: string[]): string {
  return [
    "name: 'Install dependencies'",
    "description: 'Sets up Node.js and pnpm, then installs dependencies'",
    'runs:',
    "  using: 'composite'",
    '  steps:',
    ...indent('    ', [
      '- uses: actions/setup-node@v5',
      '  with:',
      '    node-version: 22',
      ...step,
      '- uses: example-org/setup-tool@v1',
      '  with:',
      "    version: '10.32.1'",
      '- run: pnpm install --frozen-lockfile',
      '  shell: bash'
    ]),
    ''
  ].join('\n')
}

/**
 * A JavaScript action's action.yml that also lists `steps`. GitHub runs
 * only `main` for it, so only composite actions' steps count.
 */
function nodeAction(step: string[]): string {
  return [
    "name: 'Set up pnpm'",
    "description: 'Sets up pnpm'",
    'runs:',
    "  using: 'node24'",
    "  main: 'dist/index.js'",
    '  steps:',
    ...indent('    ', step),
    ''
  ].join('\n')
}

/** The pnpm/action-setup Pin for the first `version` after `anchor`. */
function pinAfter(
  path: string,
  content: string,
  anchor: string,
  version: string
): Pin {
  const start = content.indexOf(version, content.indexOf(anchor))
  return {
    path,
    kind: 'actionSetup',
    version,
    start,
    end: start + version.length
  }
}

describe('findActionSetupPins, with the pins moved by movePins', () => {
  for (const [file, path, build] of [
    ['a workflow', WORKFLOW, workflow],
    ['a composite action', COMPOSITE_ACTION, compositeAction]
  ] as const) {
    for (const [style, scalar, rewritten] of [
      ['single-quoted', "'10.32.1'", `'${B}'`],
      ['double-quoted', '"10.32.1"', `"${B}"`],
      ['bare', '10.32.1', B]
    ]) {
      it(`rewrites a ${style} version on pnpm/action-setup in ${file}, and nothing else`, () => {
        const before = build(usesFirst(scalar))

        assert.equal(movedToB(before, B), build(usesFirst(rewritten)))
        assert.deepEqual(findActionSetupPins(path, before), [
          pinAfter(path, before, 'Install pnpm', '10.32.1')
        ])
      })
    }

    for (const scalar of [
      '"10.32.\\x31"',
      '"10.32.\\u0031"',
      '"10.32.\\\n              1"'
    ]) {
      it(`rewrites the whole of a double-quoted version spelled with escapes, ${JSON.stringify(scalar)}, in ${file}`, () => {
        const before = build(usesFirst(scalar))
        const start = before.indexOf(scalar) + 1

        assert.equal(movedToB(before, B), build(usesFirst(`"${B}"`)))
        assert.deepEqual(findActionSetupPins(path, before), [
          {
            path,
            kind: 'actionSetup',
            version: '10.32.1',
            start,
            end: start + scalar.length - 2
          }
        ])
      })
    }

    it(`rewrites the version on a pnpm/action-setup step that lists with: before uses: in ${file}`, () => {
      const before = build(withFirst("'10.32.1'"))

      assert.equal(movedToB(before, B), build(withFirst(`'${B}'`)))
      assert.deepEqual(findActionSetupPins(path, before), [
        pinAfter(path, before, 'Install pnpm', '10.32.1')
      ])
    })
  }

  it('rewrites every pnpm/action-setup version in a workflow, in order, keeping comments and other inputs', () => {
    const ci = (format: string, test: string) =>
      [
        'name: CI',
        '',
        'on: [pull_request]',
        '',
        'jobs:',
        '  format:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v5',
        `      - uses: ${ACTION_SETUP}`,
        '        with:',
        `          version: ${format} # matches the Docker image`,
        '          run_install: false',
        '      - run: pnpm run fmt:check',
        '  test:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v5',
        `      - uses: ${ACTION_SETUP}`,
        '        with:',
        `          version: ${test}`,
        '      - run: pnpm test',
        ''
      ].join('\n')
    const before = ci("'10.32.1'", '11.5.1')

    assert.equal(movedToB(before, B), ci(`'${B}'`, B))
    assert.deepEqual(findActionSetupPins('.github/workflows/ci.yml', before), [
      pinAfter('.github/workflows/ci.yml', before, 'format:', '10.32.1'),
      pinAfter('.github/workflows/ci.yml', before, 'test:', '11.5.1')
    ])
  })

  for (const [what, path, content] of [
    [
      'a pnpm/action-setup step with no with:',
      WORKFLOW,
      workflow([`- uses: ${ACTION_SETUP}`])
    ],
    [
      'a pnpm/action-setup step whose with: has no version:',
      WORKFLOW,
      workflow([`- uses: ${ACTION_SETUP}`, '  with:', '    run_install: false'])
    ],
    [
      'version: ${{ env.PNPM_VERSION }} in a workflow',
      WORKFLOW,
      workflow(usesFirst('${{ env.PNPM_VERSION }}'))
    ],
    [
      "version: '${{ inputs.pnpm-version }}' in a composite action",
      COMPOSITE_ACTION,
      compositeAction(usesFirst("'${{ inputs.pnpm-version }}'"))
    ],
    [
      'a block-scalar version: |- in a workflow',
      WORKFLOW,
      workflow([
        `- uses: ${ACTION_SETUP}`,
        '  with:',
        '    version: |-',
        '      10.32.1'
      ])
    ],
    [
      'a block-scalar version: >- in a composite action',
      COMPOSITE_ACTION,
      compositeAction([
        `- uses: ${ACTION_SETUP}`,
        '  with:',
        '    version: >-',
        '      10.32.1'
      ])
    ],
    ["another action's version: in a workflow", WORKFLOW, workflow([])],
    [
      "another action's version: in a composite action",
      COMPOSITE_ACTION,
      compositeAction([])
    ],
    [
      'a non-composite action.yml',
      '.github/actions/setup/action.yml',
      nodeAction(usesFirst("'10.32.1'"))
    ]
  ]) {
    it(`leaves ${what} byte-identical and reports no pin`, () => {
      assert.equal(movedToB(content, B), content)
      assert.deepEqual(findActionSetupPins(path, content), [])
    })
  }
})
