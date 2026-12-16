import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import { findDockerfilePins, isDockerfile } from './dockerfilePins.ts'
import { movePins } from './pins.ts'
import type { Pin, PinKind } from './types.ts'

/** B, the version the pins move to. */
const B = '12.27.0'

/** Moves every pin findDockerfilePins reports in `content` to B, as pins.ts does. */
const movedToB = (content: string, version: string) =>
  movePins(content, findDockerfilePins('Dockerfile', content), version)

/**
 * A Dockerfile whose pnpm lines are `pnpmLines`. Its other lines must never
 * change: another ARG default, another package's global install, a comment
 * that names a pnpm version, and pnpm commands.
 */
function dockerfile(...pnpmLines: string[]): string {
  return [
    '# syntax=docker/dockerfile:1',
    'ARG NODE_VERSION=22.11.0',
    'FROM node:${NODE_VERSION}-slim AS base',
    '# Keep pnpm 11.5.1 here in step with package.json.',
    ...pnpmLines,
    'RUN npm install -g npm@10.9.0',
    'ENV PNPM_HOME=/pnpm',
    'WORKDIR /app',
    'COPY package.json pnpm-lock.yaml ./',
    'RUN pnpm install --frozen-lockfile',
    ''
  ].join('\n')
}

/** The Pin for `version` on the line `line` of `content`. */
function pinOn(
  path: string,
  kind: PinKind,
  content: string,
  line: string,
  version: string
): Pin {
  const start = content.indexOf(`\n${line}\n`) + 1 + line.indexOf(version)
  return { path, kind, version, start, end: start + version.length }
}

describe('isDockerfile', () => {
  it('matches files named Dockerfile, *.Dockerfile and Dockerfile.* at any depth, and no other file', () => {
    const dockerfiles = [
      'Dockerfile',
      'docker/Dockerfile',
      'api.Dockerfile',
      'docker/api.Dockerfile',
      'Dockerfile.ci',
      'a/b/Dockerfile.ci'
    ]
    const others = [
      'README.md',
      '.dockerignore',
      'docker-compose.yml',
      'Dockerfiles/README.md',
      'docs/Dockerfile-guide.md',
      'src/dockerfilePins.ts'
    ]

    assert.deepEqual(
      [...dockerfiles, ...others].filter(isDockerfile),
      dockerfiles
    )
  })
})

describe('findDockerfilePins, with the pins moved by movePins', () => {
  for (const path of [
    'Dockerfile',
    'docker/api.Dockerfile',
    'a/b/Dockerfile.ci'
  ]) {
    it(`rewrites the ARG PNPM_VERSION default in ${path} and no other line`, () => {
      const before = dockerfile('ARG PNPM_VERSION=11.5.1')

      assert.equal(movedToB(before, B), dockerfile(`ARG PNPM_VERSION=${B}`))
      assert.deepEqual(findDockerfilePins(path, before), [
        pinOn(
          path,
          'dockerfileArg',
          before,
          'ARG PNPM_VERSION=11.5.1',
          '11.5.1'
        )
      ])
      assert.ok(isDockerfile(path), `${path} is a Dockerfile`)
    })
  }

  for (const [line, version, rewritten] of [
    [
      'RUN npm install -g pnpm@10.33.0',
      '10.33.0',
      `RUN npm install -g pnpm@${B}`
    ],
    [
      'RUN npm install --global pnpm@12.10.0',
      '12.10.0',
      `RUN npm install --global pnpm@${B}`
    ],
    [
      'RUN npm install --global pnpm@11.1.2 --ignore-scripts',
      '11.1.2',
      `RUN npm install --global pnpm@${B} --ignore-scripts`
    ]
  ]) {
    it(`rewrites \`${line}\` to pnpm@B, keeping what follows the version`, () => {
      const before = dockerfile(line)

      assert.equal(movedToB(before, B), dockerfile(rewritten))
      assert.deepEqual(findDockerfilePins('docker/api.Dockerfile', before), [
        pinOn('docker/api.Dockerfile', 'npmInstall', before, line, version)
      ])
    })
  }

  for (const [what, line, version] of [
    [
      'continues onto the next line after -g',
      'RUN npm install -g \\\n    pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'continues onto a new line after install and after --global',
      'RUN npm install \\\n    --global \\\n    pnpm@12.10.0 --ignore-scripts',
      '12.10.0'
    ],
    [
      'has another flag between -g and pnpm@',
      'RUN npm install -g --ignore-scripts pnpm@11.1.2',
      '11.1.2'
    ],
    [
      'has another package between -g and pnpm@',
      'RUN npm install -g corepack@0.31.0 pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'has a comment line between -g and pnpm@',
      'RUN npm install -g \\\n    # match packageManager\n    pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'has another flag between install and -g',
      'RUN npm install --no-fund -g pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'has another flag between install and --global',
      'RUN npm install --ignore-scripts --global pnpm@11.1.2',
      '11.1.2'
    ],
    ['has -g after pnpm@', 'RUN npm install pnpm@10.33.0 -g', '10.33.0'],
    [
      'has --global after pnpm@ and another flag',
      'RUN npm install pnpm@12.10.0 --ignore-scripts --global',
      '12.10.0'
    ],
    ['is spelled npm i', 'RUN npm i -g pnpm@10.33.0', '10.33.0'],
    [
      'has --global before install',
      'RUN npm --global install pnpm@10.33.0',
      '10.33.0'
    ],
    ['has -g before i', 'RUN npm -g i pnpm@10.33.0', '10.33.0'],
    [
      'has another flag and --global before install',
      'RUN npm --no-fund --global install pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'has blanks after the continuation \\',
      'RUN npm install -g \\ \t\n    pnpm@10.33.0',
      '10.33.0'
    ],
    [
      'has pnpm@ in double quotes',
      'RUN npm install -g "pnpm@10.33.0"',
      '10.33.0'
    ],
    [
      'has pnpm@ in single quotes, and another flag after it',
      "RUN npm install --global 'pnpm@11.1.2' --ignore-scripts",
      '11.1.2'
    ],
    [
      'has another command right after the version',
      'RUN npm install -g pnpm@10.33.0&& pnpm --version',
      '10.33.0'
    ]
  ]) {
    it(`rewrites the pnpm@ version of an npm install that ${what}, keeping the rest`, () => {
      const before = dockerfile(line)

      assert.equal(
        movedToB(before, B),
        dockerfile(line.replace(`pnpm@${version}`, `pnpm@${B}`))
      )
      assert.deepEqual(findDockerfilePins('docker/api.Dockerfile', before), [
        pinOn('docker/api.Dockerfile', 'npmInstall', before, line, version)
      ])
    })
  }

  it('reports and rewrites every pin in a file, in order', () => {
    const arg = 'ARG PNPM_VERSION=11.5.1'
    const install = 'RUN npm install --global pnpm@10.33.0 --ignore-scripts'
    const before = dockerfile(arg, 'FROM base AS build', install)

    assert.equal(
      movedToB(before, B),
      dockerfile(
        `ARG PNPM_VERSION=${B}`,
        'FROM base AS build',
        `RUN npm install --global pnpm@${B} --ignore-scripts`
      )
    )
    assert.deepEqual(findDockerfilePins('Dockerfile.ci', before), [
      pinOn('Dockerfile.ci', 'dockerfileArg', before, arg, '11.5.1'),
      pinOn('Dockerfile.ci', 'npmInstall', before, install, '10.33.0')
    ])
  })

  for (const [quote, style] of [
    ['"', 'double-quoted'],
    ["'", 'single-quoted']
  ]) {
    it(`rewrites a ${style} ARG PNPM_VERSION default, keeping its quotes`, () => {
      const line = `ARG PNPM_VERSION=${quote}10.33.4${quote}`
      const before = dockerfile(line)

      assert.equal(
        movedToB(before, B),
        dockerfile(`ARG PNPM_VERSION=${quote}${B}${quote}`)
      )
      assert.deepEqual(findDockerfilePins('Dockerfile', before), [
        pinOn('Dockerfile', 'dockerfileArg', before, line, '10.33.4')
      ])
    })
  }

  for (const line of [
    'RUN npm install -g pnpm@${pnpm_version}',
    'ARG PNPM_VERSION',
    'RUN npm install -g pnpm@$PNPM_VERSION',
    '# RUN npm install -g pnpm@8.6.0',
    '  # RUN npm install --global pnpm@8.6.0 --ignore-scripts',
    '# ARG PNPM_VERSION=8.6.0',
    'RUN npm install -g corepack@0.31.0 # pnpm@8.6.0',
    'RUN npm install -g corepack@0.31.0 && corepack prepare pnpm@11.1.2 --activate',
    'RUN npm install -g corepack@0.31.0; corepack prepare pnpm@11.1.2 --activate',
    'RUN npm install -g corepack@0.31.0 || corepack prepare pnpm@11.1.2 --activate',
    'RUN npm install -g corepack@0.31.0 \\\n    && corepack prepare pnpm@11.1.2 --activate',
    'RUN npm install -g corepack@0.31.0\nRUN corepack prepare pnpm@11.1.2 --activate',
    'RUN npm install pnpm@8.6.0',
    'RUN npm install pnpm@8.6.0 --global-style',
    'RUN npm install pnpm@8.6.0 # -g',
    'RUN npm install pnpm@8.6.0 && npm install -g corepack@0.31.0',
    'RUN npm install \\\n    # -g\n    pnpm@8.6.0',
    'RUN npm --global-style install pnpm@8.6.0',
    'RUN npm -g ls && npm install pnpm@8.6.0',
    'RUN npm install -g pnpm@10.33.0${PNPM_SUFFIX}',
    'RUN npm install -g pnpm@10.33.0-$PNPM_TAG',
    'RUN npm install -g "pnpm@10.33.0${PNPM_SUFFIX}"',
    `RUN npm install -g "pnpm@10.33.0'`,
    'RUN npm install -g pnpm@10.33.0"-rc.1"',
    'ARG PNPM_VERSION=10.33.0${PNPM_SUFFIX}',
    'ARG PNPM_VERSION="10.33.0${PNPM_SUFFIX}"',
    `ARG PNPM_VERSION="10.33.0'`,
    'ARG PNPM_VERSION=10.33.0;'
  ]) {
    it(`leaves \`${line}\` byte-identical and reports no pin`, () => {
      const content = dockerfile(line)

      assert.equal(movedToB(content, B), content)
      assert.deepEqual(findDockerfilePins('Dockerfile', content), [])
    })
  }

  it('rewrites the pnpm@ version on the line after a commented-out npm install -g that ends in \\', () => {
    const install = 'RUN npm install -g pnpm@10.33.0'
    const before = dockerfile('# RUN npm install -g \\', install)

    assert.equal(
      movedToB(before, B),
      dockerfile('# RUN npm install -g \\', `RUN npm install -g pnpm@${B}`)
    )
    assert.deepEqual(findDockerfilePins('Dockerfile', before), [
      pinOn('Dockerfile', 'npmInstall', before, install, '10.33.0')
    ])
  })
})
