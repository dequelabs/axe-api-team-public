import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import semver from 'semver'
import chooseVersion, { type ChooseVersionOptions } from './chooseVersion.ts'
import { PNPM_RELEASES } from './fixtures.ts'

type Release = ChooseVersionOptions['releases'][number]

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const SEVEN_DAYS = 7 * DAY

/** npm's publish time, in ms, of a version in PNPM_RELEASES. */
function published(version: string): number {
  const release = PNPM_RELEASES.find(r => r.version === version)
  assert.ok(release, `${version} is in PNPM_RELEASES`)
  return release.published.getTime()
}

/** When npm published 12.29.0. The backports 10.34.10 and 11.29.1 came later that day. */
const T = published('12.29.0')

/** The releases in `releases` that npm had published by `now`. */
const registryAt = (
  now: number,
  releases: readonly Release[] = PNPM_RELEASES
) => releases.filter(release => release.published.getTime() <= now)

/**
 * chooseVersion with A = 11.5.1, both inputs false and the registry as of
 * `now`, unless the options say otherwise.
 */
function choose({
  now,
  ...options
}: Partial<Omit<ChooseVersionOptions, 'now'>> & { now: number }) {
  return chooseVersion({
    releases: registryAt(now),
    current: '11.5.1',
    ignoreReleaseAge: false,
    holdMajor: false,
    ...options,
    now: new Date(now)
  })
}

/** A clock for the cases that place each release relative to it. */
const NOW = Date.parse('2026-12-14T12:00:00.000Z')
const publishedAgo = (version: string, ago: number): Release => ({
  version,
  published: new Date(NOW - ago)
})

/** Checks the fixture copies npm's order: 12.29.0, then 10.34.10 and 11.29.1 later that day. */
function assertBackportsCameLaterThatDay() {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  assert.ok(T < published('10.34.10'), '10.34.10 came after 12.29.0')
  assert.ok(
    published('10.34.10') < published('11.29.1'),
    '11.29.1 came after 10.34.10'
  )
  assert.equal(day(published('11.29.1')), day(T))
}

/** A stable 13.x, old enough at every clock below. pnpm has published none yet. */
const STABLE_13: Release = {
  version: '13.0.0',
  published: new Date('2026-12-01T00:00:00.000Z')
}
const WITH_STABLE_13 = [...PNPM_RELEASES, STABLE_13]

describe('chooseVersion', () => {
  it('with default inputs, returns the highest stable version published at least 7 days before now', () => {
    assert.equal(
      choose({
        now: NOW,
        releases: [
          publishedAgo('12.26.0', 20 * DAY),
          publishedAgo('12.27.0', 10 * DAY),
          publishedAgo('12.28.0', 6 * DAY + 18 * HOUR)
        ]
      }),
      '12.27.0'
    )
  })

  it('with default inputs, counts a version published exactly 7×24h before now', () => {
    assert.equal(
      choose({
        now: NOW,
        releases: [
          publishedAgo('12.27.0', 10 * DAY),
          publishedAgo('12.28.0', SEVEN_DAYS)
        ]
      }),
      '12.28.0'
    )
  })

  it('with default inputs, does not count a version published 1 ms less than 7×24h before now', () => {
    assert.equal(
      choose({
        now: NOW,
        releases: [
          publishedAgo('12.27.0', 10 * DAY),
          publishedAgo('12.28.0', SEVEN_DAYS - 1)
        ]
      }),
      '12.27.0'
    )
  })

  it('with backports published after 12.29.0, returns 12.29.0 with the override a day later', () => {
    assertBackportsCameLaterThatDay()

    assert.equal(choose({ now: T + DAY, ignoreReleaseAge: true }), '12.29.0')
  })

  it('with backports published after 12.29.0, returns 12.29.0 without the override 8 days later, when all three are at least 7 days old', () => {
    assertBackportsCameLaterThatDay()
    const now = T + 8 * DAY
    for (const version of ['12.29.0', '10.34.10', '11.29.1']) {
      assert.ok(
        now - published(version) >= SEVEN_DAYS,
        `${version} is at least 7 days old`
      )
    }

    assert.equal(choose({ now }), '12.29.0')
  })

  it('with the override only, returns the highest stable version though it was published one hour ago', () => {
    assert.equal(choose({ now: T + HOUR, ignoreReleaseAge: true }), '12.29.0')
  })

  for (const ignoreReleaseAge of [false, true]) {
    it(`never returns a prerelease that is the highest version and older than 7 days, with the override ${ignoreReleaseAge}`, () => {
      const now = T + 9 * DAY
      assert.equal(
        semver.rsort(PNPM_RELEASES.map(r => r.version))[0],
        '13.0.0-alpha.0'
      )
      assert.ok(now - published('13.0.0-alpha.0') >= SEVEN_DAYS)

      assert.equal(choose({ now, ignoreReleaseAge }), '12.29.0')
    })
  }

  for (const { when, now, ignoreReleaseAge, expected } of [
    {
      when: 'a day after 12.29.0',
      now: T + DAY,
      ignoreReleaseAge: false,
      expected: '11.29.0'
    },
    {
      when: '8 days after 12.29.0',
      now: T + 8 * DAY,
      ignoreReleaseAge: false,
      expected: '11.29.1'
    },
    {
      when: 'an hour after 12.29.0',
      now: T + HOUR,
      ignoreReleaseAge: true,
      expected: '11.29.0'
    },
    {
      when: 'a day after 12.29.0',
      now: T + DAY,
      ignoreReleaseAge: true,
      expected: '11.29.1'
    }
  ]) {
    it(`with hold-major and A = 11.5.1, returns the highest qualifying 11.x, ${expected}, ${when} with the override ${ignoreReleaseAge}, though 12.x and 13.x versions qualify`, () => {
      const releases = registryAt(now, WITH_STABLE_13)
      const qualifies = (line: number) =>
        releases.some(
          release =>
            semver.major(release.version) === line &&
            semver.prerelease(release.version) === null &&
            (ignoreReleaseAge ||
              now - release.published.getTime() >= SEVEN_DAYS)
        )
      assert.ok(qualifies(12), 'a stable 12.x qualifies')
      assert.ok(qualifies(13), 'a stable 13.x qualifies')

      assert.equal(
        choose({ now, releases, holdMajor: true, ignoreReleaseAge }),
        expected
      )
    })
  }

  it('with hold-major and A = 11.5.1, returns only 11.x versions at every hour from 10 days before 12.29.0 to 10 days after, with and without the override', () => {
    for (let now = T - 10 * DAY; now <= T + 10 * DAY; now += HOUR) {
      for (const ignoreReleaseAge of [false, true]) {
        assert.match(
          String(
            choose({
              now,
              releases: registryAt(now, WITH_STABLE_13),
              holdMajor: true,
              ignoreReleaseAge
            })
          ),
          /^11\.\d+\.\d+$/,
          `at ${new Date(now).toISOString()} with the override ${ignoreReleaseAge}`
        )
      }
    }
  })

  it('with both inputs set and A = 11.5.1, returns 11.29.1, published one hour ago, not 12.29.0', () => {
    const now = published('11.29.1') + HOUR
    assert.ok(published('12.29.0') <= now, '12.29.0 is published by now')

    assert.equal(
      choose({ now, holdMajor: true, ignoreReleaseAge: true }),
      '11.29.1'
    )
  })

  it('returns null when every stable version is under 7 days old', () => {
    assert.equal(
      choose({
        now: NOW,
        releases: [
          publishedAgo('12.28.0', 6 * DAY + 18 * HOUR),
          publishedAgo('12.29.0', HOUR)
        ]
      }),
      null
    )
  })

  it('returns null when the only version at least 7 days old is a prerelease', () => {
    assert.equal(
      choose({
        now: NOW,
        releases: [
          publishedAgo('13.0.0-alpha.0', 30 * DAY),
          publishedAgo('12.29.0', HOUR)
        ]
      }),
      null
    )
  })

  it("returns null with hold-major when A's major line has no stable release", () => {
    // PNPM_RELEASES has no 9.x.
    assert.equal(
      choose({
        now: T + 9 * DAY,
        current: '9.15.9',
        holdMajor: true,
        ignoreReleaseAge: true
      }),
      null
    )
  })
})
