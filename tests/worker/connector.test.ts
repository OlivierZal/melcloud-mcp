import { env, waitUntil, exports as worker } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { toCodeChallenge } from '../../src/github.ts'
import { TEST_HOMEY_WEBHOOK_URL } from '../secrets.ts'
import { type WireRequest, interceptWire, stageWire } from '../wire.ts'

// The runtime's own, telling what it was handed: a promise it did not get
// may be dropped once the request is answered.
vi.mock(import('cloudflare:workers'), async (importOriginal) => {
  const workers = await importOriginal()
  return {
    ...(workers as object),
    waitUntil: vi.fn<typeof workers.waitUntil>(workers.waitUntil),
  }
})

// The connector as a client meets it, inside the runtime it is deployed
// on: discovery, registration, consent, the GitHub sign-in (GitHub itself
// a stand-in), the token, then the tools over the MELCloud stand-in.

const ORIGIN = 'https://melcloud-mcp.example.workers.dev'

const CLIENT_REDIRECT = 'https://client.example/callback'

const VERIFIER = 'client-verifier-of-the-test-suite-0123456789-abcdefghij'

interface Session {
  readonly cookies: Map<string, string>
}

// A browser's cookie jar, by hand: the consent and the upstream sign-in
// are bound to the browser that began them.
const send = async (
  session: Session,
  path: string,
  init: RequestInit = {},
): Promise<Response> => {
  const headers = new Headers(init.headers)
  if (session.cookies.size > 0) {
    headers.set(
      'Cookie',
      [...session.cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join('; '),
    )
  }
  const response = await worker.default.fetch(
    new Request(new URL(path, ORIGIN), {
      ...init,
      headers,
      redirect: 'manual',
    }),
  )
  for (const cookie of response.headers.getSetCookie()) {
    const [pair = ''] = cookie.split(';', 1)
    const separator = pair.indexOf('=')
    session.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
  }
  return response
}

const toLocation = (response: Response): URL =>
  new URL(response.headers.get('Location') ?? '')

// The two hosts the sign-in talks to, matched whole: a suffix would take
// `notgithub.com` for GitHub too.
const GITHUB_HOSTS = new Set(['api.github.com', 'github.com'])

// GitHub, reduced to the two answers the sign-in reads, or out of order.
const stageGithub = (githubId: number, isDown = false): void => {
  const melcloud = globalThis.fetch
  vi.stubGlobal(
    'fetch',
    async (input: string | Request | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      const { hostname, pathname } = new URL(request.url)
      if (isDown && GITHUB_HOSTS.has(hostname)) {
        return new Response('<html>Unicorn!</html>', { status: 503 })
      }
      if (
        hostname === 'github.com' &&
        pathname === '/login/oauth/access_token'
      ) {
        return Response.json({ access_token: 'github-token' })
      }
      if (hostname === 'api.github.com' && pathname === '/user') {
        return Response.json({ id: githubId, login: 'someone' })
      }
      return melcloud(input, init)
    },
  )
}

// Homey's webhook relay, ahead of the stand-ins staged before it: it takes
// the requests to the address the Worker holds, and answers them as
// Homey's does, or as told.
const stageHomey = (
  answer: () => Response = () => new Response('OK'),
): Request[] => {
  const notices: Request[] = []
  interceptWire(async (request, pass) => {
    if (request.url !== TEST_HOMEY_WEBHOOK_URL) {
      return pass()
    }
    notices.push(request)
    return answer()
  })
  return notices
}

const register = async (session: Session): Promise<string> => {
  const response = await send(session, '/register', {
    body: JSON.stringify({
      client_name: 'Test <client>',
      grant_types: ['authorization_code', 'refresh_token'],
      redirect_uris: [CLIENT_REDIRECT],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  })
  const { client_id: clientId } = await response.json<{ client_id: string }>()
  return clientId
}

// Up to the answer GitHub's page would send the browser back with.
const signIn = async (
  session: Session,
  clientId: string,
): Promise<Response> => {
  const authorize = new URLSearchParams({
    client_id: clientId,
    code_challenge: await toCodeChallenge(VERIFIER),
    code_challenge_method: 'S256',
    redirect_uri: CLIENT_REDIRECT,
    resource: env.MCP_RESOURCE,
    response_type: 'code',
    state: 'client-state',
  })
  const page = await send(session, `/authorize?${authorize.toString()}`)
  const html = await page.text()
  const handle = /name="handle" type="hidden" value="(?<handle>[^"]+)"/v.exec(
    html,
  )?.groups?.handle

  expect(html).toContain('Test &lt;client&gt;')
  expect(html).toContain('client.example')

  const approved = await send(session, '/authorize', {
    body: new URLSearchParams({ decision: 'approve', handle: handle ?? '' }),
    method: 'POST',
  })
  const github = toLocation(approved)

  expect(github.origin).toBe('https://github.com')
  expect(github.searchParams.get('code_challenge_method')).toBe('S256')

  return send(
    session,
    `/callback?code=github-code&state=${github.searchParams.get('state') ?? ''}`,
  )
}

const toAccessToken = async (
  session: Session,
  clientId: string,
  code: string,
): Promise<string> => {
  const response = await send(session, '/token', {
    body: new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: VERIFIER,
      grant_type: 'authorization_code',
      redirect_uri: CLIENT_REDIRECT,
      resource: env.MCP_RESOURCE,
    }),
    method: 'POST',
  })
  const { access_token: accessToken } = await response.json<{
    access_token: string
  }>()
  return accessToken
}

const connect = async (): Promise<{
  readonly accessToken: string
  readonly clientId: string
  readonly notices: Request[]
  readonly requests: WireRequest[]
  readonly session: Session
}> => {
  const requests = stageWire()
  stageGithub(4242)
  const notices = stageHomey()
  const session: Session = { cookies: new Map() }
  const clientId = await register(session)
  const back = toLocation(await signIn(session, clientId))

  expect(back.origin + back.pathname).toBe(CLIENT_REDIRECT)
  expect(back.searchParams.get('state')).toBe('client-state')

  return {
    accessToken: await toAccessToken(
      session,
      clientId,
      back.searchParams.get('code') ?? '',
    ),
    clientId,
    notices,
    requests,
    session,
  }
}

const answerSchema = z.object({
  error: z.object({ message: z.string() }).optional(),
  result: z.record(z.string(), z.unknown()).optional(),
})

// What a client is told of a tool before it calls it: what the tool does,
// and what each of its inputs is. The inputs are flat, one level of fields:
// a nested one would have to be read here too.
const inputsSchema = z.record(
  z.string(),
  z.object({ description: z.string().optional() }),
)

const listedToolSchema = z.object({
  description: z.string(),
  inputSchema: z.object({ properties: inputsSchema }),
  name: z.string(),
})

// The hints a tool lists, every one of them: a hint added beside those a
// test names is read too.
const hintedToolSchema = z.object({
  annotations: z.record(z.string(), z.unknown()),
  name: z.string(),
})

// One JSON-RPC exchange with the MCP endpoint, whichever way it answers:
// its result, or what it refused the request with.
const exchange = async (
  accessToken: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<z.infer<typeof answerSchema>> => {
  const response = await worker.default.fetch(
    new Request(`${ORIGIN}/mcp`, {
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
      headers: {
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-06-18',
      },
      method: 'POST',
    }),
  )
  const text = await response.text()
  const payload = text.startsWith('{')
    ? text
    : (/^data: (?<json>.+)$/mv.exec(text)?.groups?.json ?? '{}')
  return answerSchema.parse(JSON.parse(payload))
}

const call = async (
  accessToken: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Record<string, unknown>> => {
  const { result = {} } = await exchange(accessToken, method, params)
  return result
}

describe('the connector on its runtime', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('should challenge a request that carries no token, pointing at its metadata', async () => {
    const response = await worker.default.fetch(
      new Request(`${ORIGIN}/mcp`, { body: '{}', method: 'POST' }),
    )

    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toContain(
      'resource_metadata=',
    )
  })

  it('should describe itself as the clients of Claude expect', async () => {
    const server = await worker.default.fetch(
      new Request(`${ORIGIN}/.well-known/oauth-authorization-server`),
    )
    const resource = await worker.default.fetch(
      new Request(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`),
    )

    await expect(server.json()).resolves.toMatchObject({
      client_id_metadata_document_supported: true,
      code_challenge_methods_supported: ['S256'],
      registration_endpoint: `${ORIGIN}/register`,
    })
    await expect(resource.json()).resolves.toMatchObject({
      resource: env.MCP_RESOURCE,
    })
  })

  it('should let the allowed account in and serve it the three tools', async () => {
    const { accessToken } = await connect()

    const { tools } = await call(accessToken, 'tools/list')
    const readHints = { openWorldHint: true, readOnlyHint: true }

    // Not a partial match, which lets through a hint nobody named.
    expect(z.array(hintedToolSchema).parse(tools)).toStrictEqual([
      { annotations: readHints, name: 'list_ata_zones' },
      { annotations: readHints, name: 'get_ata_group_state' },
      {
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
          readOnlyHint: false,
        },
        name: 'update_ata_group_state',
      },
    ])
  })

  // What no one tool's description can say, the order of the three and what
  // holds for all of them, is told once, where a client reads it first. It
  // names each tool the server lists: a tool renamed or added without it
  // turns this red.
  it('should tell a client how its tools go together, naming each of them', async () => {
    const { accessToken } = await connect()

    const { instructions } = z
      .object({ instructions: z.string() })
      .parse(
        await call(accessToken, 'initialize', {
          capabilities: {},
          clientInfo: { name: 'a client', version: '1.0.0' },
          protocolVersion: '2025-06-18',
        }),
      )
    const { tools } = await call(accessToken, 'tools/list')
    const names = z
      .array(z.object({ name: z.string() }))
      .parse(tools)
      .map(({ name }) => name)

    expect(names).toHaveLength(3)
    expect(names.filter((name) => !instructions.includes(name))).toStrictEqual(
      [],
    )
  })

  // What a caller reads of a tool is all it knows before it calls: each
  // input says what it is, one added without a word turning this red, and
  // the two rules a change is refused for are said there, the schema a
  // client lists carrying none of them.
  it('should say what each input is, and what a change is refused for', async () => {
    const { accessToken } = await connect()

    const { tools } = await call(accessToken, 'tools/list')
    const listed = z.array(listedToolSchema).parse(tools)
    const inputs = listed.flatMap(({ inputSchema: { properties }, name }) =>
      Object.entries(properties).map(([input, { description = '' }]) => ({
        description,
        input: `${name}.${input}`,
      })),
    )
    const said = new Map(
      inputs.map(({ description, input }) => [input, description]),
    )

    expect(
      inputs.filter(({ description }) => description.trim() === ''),
    ).toStrictEqual([])
    expect(
      listed.find(({ name }) => name === 'update_ata_group_state')?.description,
    ).toContain('at least one')
    expect(said.get('update_ata_group_state.setTemperature')).toMatch(
      /from 10 to 31\. .*16 °C or more: .* is refused$/v,
    )
    expect(said.get('update_ata_group_state.operationMode')).toMatch(
      /: auto, cool, dry$/v,
    )
  })

  // A client checks an answer against the tools it listed before the last
  // deployment, and the schema it holds may be closed on its fields: what
  // it does not ask for must not reach it. Claude Code refused every read
  // the day `units` was answered to all.
  it('should answer the units of a zone to who asks for them alone', async () => {
    const { accessToken } = await connect()
    const read = async (asked: Record<string, unknown>): Promise<unknown> => {
      const { structuredContent } = await call(accessToken, 'tools/call', {
        arguments: { ...asked, zoneId: 'buildings_1' },
        name: 'get_ata_group_state',
      })
      return structuredContent
    }

    await expect(read({})).resolves.toStrictEqual({
      accounts: { classic: 'signed_in', home: 'not_configured' },
      memberModes: ['heat'],
      state: {
        fanSpeed: 'moderate',
        operationMode: null,
        power: null,
        setTemperature: 24,
        vaneHorizontal: 'auto',
        vaneVertical: 'auto',
      },
      zoneId: 'buildings_1',
    })
    await expect(read({ includeUnits: true })).resolves.toMatchObject({
      units: [
        { name: 'Bureau', reachable: true, roomTemperature: 19.5 },
        { name: 'Salon', reachable: true, roomTemperature: 22 },
      ],
    })
  })

  // A client may check an answer against the tools it listed before the
  // last deployment: a schema closed on its fields would then refuse one
  // that gained a field, and the widgets behind that client with it.
  it('should announce answers that may gain a field', async () => {
    const { accessToken } = await connect()

    const { tools } = await call(accessToken, 'tools/list')

    // Not a partial match, which takes `false` for `{}`.
    const answer: { readonly outputSchema: unknown } = {
      outputSchema: expect.objectContaining({ additionalProperties: {} }),
    }

    expect(tools).toStrictEqual([
      expect.objectContaining(answer),
      expect.objectContaining(answer),
      expect.objectContaining(answer),
    ])
  })

  it('should read a zone and the zone list in one call, on the real SDK', async () => {
    const { accessToken } = await connect()

    const { structuredContent } = await call(accessToken, 'tools/call', {
      arguments: { includeZones: true, zoneId: 'buildings_1' },
      name: 'get_ata_group_state',
    })

    expect(structuredContent).toMatchObject({
      accounts: { classic: 'signed_in', home: 'not_configured' },
      memberModes: ['heat'],
      state: { fanSpeed: 'moderate', setTemperature: 24 },
      zoneId: 'buildings_1',
      zones: [
        { id: 'buildings_1', level: 0, name: 'Domicile' },
        { id: 'devices_12', level: 1, name: 'Bureau' },
        { id: 'devices_11', level: 1, name: 'Salon' },
      ],
    })
  })

  it('should write a zone in one request to MELCloud', async () => {
    const { accessToken, requests } = await connect()

    const { structuredContent } = await call(accessToken, 'tools/call', {
      arguments: { power: false, zoneId: 'buildings_1' },
      name: 'update_ata_group_state',
    })

    expect(structuredContent).toStrictEqual({
      accounts: { classic: 'signed_in', home: 'not_configured' },
      requested: { power: false },
      zoneId: 'buildings_1',
    })
    expect(
      requests.filter(({ path }) => path.endsWith('/Group/SetAta')),
    ).toStrictEqual([
      {
        body: { Specification: { BuildingID: 1 }, State: { Power: false } },
        method: 'POST',
        path: '/Mitsubishi.Wifi.Client/Group/SetAta',
      },
    ])
  })

  it('should answer a zone it does not know with an error, not a crash', async () => {
    const { accessToken } = await connect()

    await expect(
      call(accessToken, 'tools/call', {
        arguments: { zoneId: 'buildings_99' },
        name: 'get_ata_group_state',
      }),
    ).resolves.toStrictEqual({
      content: [
        {
          text: 'No air-to-air zone "buildings_99": list the zones again (MELCloud Classic: signed_in, MELCloud Home: not_configured)',
          type: 'text',
        },
      ],
      isError: true,
    })
  })

  it('should say that an account did not answer, not that its zone is gone', async () => {
    const { accessToken } = await connect()
    stageWire({ classicListingStatus: 403 })

    await expect(
      call(accessToken, 'tools/call', {
        arguments: { power: false, zoneId: 'buildings_1' },
        name: 'update_ata_group_state',
      }),
    ).resolves.toStrictEqual({
      content: [
        {
          text: 'MELCloud Classic is not signed in, so zone "buildings_1" is out of reach for now. The zone is not gone: it comes back with its account (MELCloud Classic: signed_out, MELCloud Home: not_configured)',
          type: 'text',
        },
      ],
      isError: true,
    })
  })

  // On the runtime, calls that arrive together are requests of their own:
  // the sign-in one of them makes is waited for across them. This suite's
  // runtime has the cross-request handling of promises switched off, which
  // a deployment has on: what a request does there with another request's
  // promise was measured apart, on the runtime itself (CLAUDE.md).
  it('should sign in once to MELCloud for calls made at once', async () => {
    const { accessToken } = await connect()
    await env.SESSION_KV.delete('melcloud:classic')
    const requests = stageWire({ delayMs: 5 })

    const answers = await Promise.all(
      Array.from({ length: 4 }, async () =>
        call(accessToken, 'tools/call', {
          arguments: {},
          name: 'list_ata_zones',
        }),
      ),
    )

    const served = {
      structuredContent: {
        accounts: { classic: 'signed_in', home: 'not_configured' },
      },
    }

    expect(answers).toMatchObject([served, served, served, served])
    expect(
      requests.filter(({ path }) => path.endsWith('/Login/ClientLogin3')),
    ).toHaveLength(1)
  })

  it('should refuse a cold setpoint named with a mode that can cool, nothing sent', async () => {
    const { accessToken, requests } = await connect()

    const answer = await exchange(accessToken, 'tools/call', {
      arguments: {
        operationMode: 'cool',
        setTemperature: 12,
        zoneId: 'buildings_1',
      },
      name: 'update_ata_group_state',
    })

    expect(JSON.stringify(answer)).toContain(
      'A mode that can cool takes 16 °C or more',
    )
    expect(answer.result?.structuredContent).toBeUndefined()
    expect(
      requests.filter(({ path }) => path.endsWith('/SetAta')),
    ).toHaveLength(0)
  })

  it('should take a setpoint on that floor with a mode that can cool', async () => {
    const { accessToken } = await connect()

    const { structuredContent } = await call(accessToken, 'tools/call', {
      arguments: {
        operationMode: 'cool',
        setTemperature: 16,
        zoneId: 'buildings_1',
      },
      name: 'update_ata_group_state',
    })

    expect(structuredContent).toMatchObject({
      requested: { operationMode: 'cool', setTemperature: 16 },
    })
  })

  // The words of the refusal are the ones the tool is listed with.
  it('should refuse a change that names no setting, nothing sent and Homey not told', async () => {
    const { accessToken, notices, requests } = await connect()

    const answer = await exchange(accessToken, 'tools/call', {
      arguments: { zoneId: 'buildings_1' },
      name: 'update_ata_group_state',
    })

    expect(JSON.stringify(answer)).toContain(
      'Give at least one setting to change',
    )
    expect(answer.result?.structuredContent).toBeUndefined()
    expect(
      requests.filter(({ path }) => path.endsWith('/SetAta')),
    ).toHaveLength(0)
    expect(notices).toStrictEqual([])
  })

  it('should take that setpoint with a mode that only heats', async () => {
    const { accessToken } = await connect()

    const { structuredContent } = await call(accessToken, 'tools/call', {
      arguments: {
        operationMode: 'heat',
        setTemperature: 12,
        zoneId: 'buildings_1',
      },
      name: 'update_ata_group_state',
    })

    expect(structuredContent).toStrictEqual({
      accounts: { classic: 'signed_in', home: 'not_configured' },
      requested: { operationMode: 'heat', setTemperature: 12 },
      zoneId: 'buildings_1',
    })
  })

  it('should tell Homey of a write it sent, once, at the address it holds, the runtime keeping hold of it', async () => {
    const { accessToken, notices } = await connect()
    const handed = vi.mocked(waitUntil).mock.calls.length

    await call(accessToken, 'tools/call', {
      arguments: { power: false, zoneId: 'buildings_1' },
      name: 'update_ata_group_state',
    })

    expect(notices.map(({ method, url }) => [method, url])).toStrictEqual([
      ['GET', TEST_HOMEY_WEBHOOK_URL],
    ])
    expect(waitUntil).toHaveBeenCalledTimes(handed + 1)
    await expect(
      vi.mocked(waitUntil).mock.lastCall?.[0],
    ).resolves.toBeUndefined()
  })

  // What writes nothing tells Homey nothing: a read, and a change refused
  // before anything is sent.
  it('should tell Homey nothing of a read or of a change refused before sending', async () => {
    const { accessToken, notices } = await connect()

    await call(accessToken, 'tools/call', {
      arguments: { zoneId: 'buildings_1' },
      name: 'get_ata_group_state',
    })
    const answer = await exchange(accessToken, 'tools/call', {
      arguments: {
        operationMode: 'cool',
        setTemperature: 12,
        zoneId: 'buildings_1',
      },
      name: 'update_ata_group_state',
    })

    expect(answer.result?.structuredContent).toBeUndefined()
    expect(notices).toStrictEqual([])
  })

  // A refusal may stand for a part of a house alone: the tool says it
  // failed, and Homey reads what the units hold.
  it('should tell Homey of a write MELCloud refused', async () => {
    const { accessToken } = await connect()
    stageWire({
      classicWrite: {
        AttributeErrors: { SetTemperature: ['Invalid value'] },
        Success: false,
      },
    })
    const notices = stageHomey()

    const answer = await exchange(accessToken, 'tools/call', {
      arguments: { setTemperature: 22, zoneId: 'buildings_1' },
      name: 'update_ata_group_state',
    })

    expect(JSON.stringify(answer)).toContain('Invalid value')
    expect(notices).toHaveLength(1)
  })

  // The notice is the runtime's to finish after the answer: what becomes
  // of it changes nothing of what the tool answers.
  it('should answer a write the same when Homey does not take the notice', async () => {
    const { accessToken } = await connect()
    const notices = stageHomey(() => {
      throw new TypeError('Network connection lost')
    })
    const errors = vi.spyOn(console, 'error').mockReturnValue()

    const { structuredContent } = await call(accessToken, 'tools/call', {
      arguments: { power: false, zoneId: 'buildings_1' },
      name: 'update_ata_group_state',
    })

    expect(structuredContent).toStrictEqual({
      accounts: { classic: 'signed_in', home: 'not_configured' },
      requested: { power: false },
      zoneId: 'buildings_1',
    })
    expect(notices).toHaveLength(1)

    await vi.waitUntil(() => errors.mock.calls.length > 0)

    expect(errors.mock.calls).toStrictEqual([
      ['Homey was not told of a write: TypeError'],
    ])
  })

  it('should turn any other GitHub account away, no grant stored', async () => {
    stageWire()
    stageGithub(1)
    const session: Session = { cookies: new Map() }

    const back = toLocation(await signIn(session, await register(session)))
    const { keys } = await env.OAUTH_KV.list({ prefix: 'grant:1:' })

    expect(back.searchParams.get('error')).toBe('access_denied')
    expect(back.searchParams.has('code')).toBe(false)
    expect(keys).toHaveLength(0)
  })

  it('should store its grants under the account it lets in', async () => {
    await connect()

    const { keys } = await env.OAUTH_KV.list({ prefix: 'grant:4242:' })

    expect(keys.length).toBeGreaterThan(0)
  })

  it('should tell the client when GitHub does not complete the sign-in', async () => {
    stageWire()
    stageGithub(4242, true)
    const session: Session = { cookies: new Map() }

    const back = toLocation(await signIn(session, await register(session)))

    expect(back.origin + back.pathname).toBe(CLIENT_REDIRECT)
    expect(back.searchParams.get('error')).toBe('server_error')
    expect(back.searchParams.has('code')).toBe(false)
  })

  it('should ask for consent again at every sign-in, in the same browser too', async () => {
    const { clientId, session } = await connect()
    const authorize = new URLSearchParams({
      client_id: clientId,
      code_challenge: await toCodeChallenge(VERIFIER),
      code_challenge_method: 'S256',
      redirect_uri: CLIENT_REDIRECT,
      resource: env.MCP_RESOURCE,
      response_type: 'code',
    })

    const page = await send(session, `/authorize?${authorize.toString()}`)

    expect(page.status).toBe(200)
    await expect(page.text()).resolves.toContain('name="handle"')
  })

  it.each([
    ['no body', {}],
    [
      'a body that is no form',
      { body: '{}', headers: { 'Content-Type': 'application/json' } },
    ],
  ])(
    'should refuse a consent posted with %s, not fail on it',
    async (_label, init) => {
      const response = await send({ cookies: new Map() }, '/authorize', {
        ...init,
        method: 'POST',
      })

      expect(response.status).toBe(400)
    },
  )

  it('should send a refused consent back to the client', async () => {
    const session: Session = { cookies: new Map() }
    const authorize = new URLSearchParams({
      client_id: await register(session),
      code_challenge: await toCodeChallenge(VERIFIER),
      code_challenge_method: 'S256',
      redirect_uri: CLIENT_REDIRECT,
      resource: env.MCP_RESOURCE,
      response_type: 'code',
    })
    const page = await send(session, `/authorize?${authorize.toString()}`)
    const handle = /name="handle" type="hidden" value="(?<handle>[^"]+)"/v.exec(
      await page.text(),
    )?.groups?.handle

    const denied = await send(session, '/authorize', {
      body: new URLSearchParams({ decision: 'deny', handle: handle ?? '' }),
      method: 'POST',
    })

    expect(toLocation(denied).searchParams.get('error')).toBe('access_denied')
  })
})
