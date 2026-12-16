import { describe, it, mock } from 'node:test'
import { strict as assert } from 'node:assert'
import getPnpmReleases, { type PnpmRelease } from './registry.ts'
import { PNPM_PACKUMENT, PNPM_RELEASES } from './fixtures.ts'

const PACKUMENT_URL = 'https://registry.npmjs.org/pnpm'

/** A stubbed fetch that answers every request with `status` and a JSON `body`. */
function fakeFetch(status: number, body: unknown, statusText = '') {
  return mock.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        statusText,
        headers: { 'content-type': 'application/json' }
      })
  )
}

const requestUrl = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : String(input)

const requestMethod = (input: RequestInfo | URL, init?: RequestInit) =>
  (
    init?.method ?? (input instanceof Request ? input.method : 'GET')
  ).toUpperCase()

const byVersion = (releases: PnpmRelease[]) =>
  [...releases].sort((a, b) => a.version.localeCompare(b.version))

describe('getPnpmReleases', () => {
  it('makes exactly one GET, to https://registry.npmjs.org/pnpm', async () => {
    const fetch = fakeFetch(200, PNPM_PACKUMENT)

    await getPnpmReleases(fetch)

    assert.equal(fetch.mock.callCount(), 1)
    const [input, init] = fetch.mock.calls[0].arguments
    assert.equal(requestUrl(input), PACKUMENT_URL)
    assert.equal(requestMethod(input, init), 'GET')
  })

  it("returns each published version with npm's publish time and its dist.integrity, and nothing for created, modified or an unpublished version", async () => {
    // PNPM_PACKUMENT's time map also holds created, modified and 2.18.1,
    // which has no versions entry.
    const releases = await getPnpmReleases(fakeFetch(200, PNPM_PACKUMENT))

    assert.deepEqual(byVersion(releases), byVersion(PNPM_RELEASES))
  })

  for (const [status, statusText] of [
    [404, 'Not Found'],
    [503, 'Service Unavailable']
  ] as const) {
    it(`throws an error naming the URL and the status when the registry answers ${status}`, async () => {
      await assert.rejects(
        getPnpmReleases(fakeFetch(status, { error: statusText }, statusText)),
        (error: Error) => {
          assert.ok(
            error.message.includes(PACKUMENT_URL),
            `"${error.message}" names ${PACKUMENT_URL}`
          )
          assert.match(error.message, new RegExp(`\\b${status}\\b`))
          return true
        }
      )
    })
  }

  it('throws an error naming the URL, the network error and its cause when the request itself fails', async () => {
    const fetch = mock.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('fetch failed', {
        cause: new Error('getaddrinfo ENOTFOUND registry.npmjs.org')
      })
    })

    await assert.rejects(getPnpmReleases(fetch), (error: Error) => {
      assert.ok(
        error.message.includes(PACKUMENT_URL),
        `"${error.message}" names ${PACKUMENT_URL}`
      )
      assert.match(error.message, /fetch failed/)
      assert.match(error.message, /getaddrinfo ENOTFOUND registry\.npmjs\.org/)
      return true
    })
  })

  const refused = (address: string) =>
    Object.assign(new Error(`connect ECONNREFUSED ${address}:443`), {
      code: 'ECONNREFUSED'
    })

  for (const [what, cause, reason] of [
    [
      'an AggregateError with an empty message, as when every address of the host refuses the connection, by its errors',
      Object.assign(
        new AggregateError([refused('::1'), refused('127.0.0.1')], ''),
        { code: 'ECONNREFUSED' }
      ),
      /\(connect ECONNREFUSED ::1:443; connect ECONNREFUSED 127\.0\.0\.1:443\)$/
    ],
    [
      'an error with an empty message, by its code',
      Object.assign(new Error(''), { code: 'ECONNRESET' }),
      /: fetch failed \(ECONNRESET\)$/
    ],
    [
      'an error with an empty message and no code, by nothing',
      new Error(''),
      /: fetch failed$/
    ]
  ] as const) {
    it(`gives the reason of a cause that is ${what}, with no empty parentheses`, async () => {
      const fetch = mock.fn<typeof globalThis.fetch>(async () => {
        throw new TypeError('fetch failed', { cause })
      })

      await assert.rejects(getPnpmReleases(fetch), (error: Error) => {
        assert.ok(
          error.message.includes(PACKUMENT_URL),
          `"${error.message}" names ${PACKUMENT_URL}`
        )
        assert.match(error.message, reason)
        assert.ok(!error.message.includes('()'), `"${error.message}" has ()`)
        return true
      })
    })
  }

  for (const [what, body, reason] of [
    [
      'the connection drops after the response headers',
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"versions":{'))
          // What Node's fetch does when the socket closes mid-body.
          controller.error(
            new TypeError('terminated', {
              cause: new Error('other side closed')
            })
          )
        }
      }),
      /: terminated \(other side closed\)$/
    ],
    [
      'a proxy answers 200 with an HTML page',
      '<html><body>Proxy login</body></html>',
      /is not valid JSON/
    ]
  ] as const) {
    it(`throws an error naming the URL and the reason when ${what}`, async () => {
      const fetch = mock.fn<typeof globalThis.fetch>(
        async () => new Response(body, { status: 200 })
      )

      await assert.rejects(getPnpmReleases(fetch), (error: Error) => {
        assert.ok(
          error.message.includes(PACKUMENT_URL),
          `"${error.message}" names ${PACKUMENT_URL}`
        )
        assert.match(error.message, reason)
        return true
      })
    })
  }

  it('throws an error ending with the network error when it has no cause', async () => {
    const fetch = mock.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('fetch failed')
    })

    await assert.rejects(getPnpmReleases(fetch), /: fetch failed$/)
  })
})
