import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toMelcloudOptions } from '../../src/environment.ts'
import { type Melcloud, openMelcloud } from '../../src/melcloud/clients.ts'
import { readAtaGroup, writeAtaGroup } from '../../src/melcloud/group.ts'
import { listAtaZones } from '../../src/melcloud/targets.ts'
import { type WireOptions, type WireRequest, stageWire } from '../wire.ts'

// MELCloud Home on the runtime the connector is deployed on: its sign-in
// is the part of the SDK that leans most on Node (a cookie jar, hashes,
// redirects followed by hand), and its failures are what arm a timer.

const HOME_ONLY = {
  classic: null,
  home: { password: 'home-password', username: 'someone@example.com' },
} as const

const open = async (
  options: WireOptions = {},
): Promise<{
  readonly melcloud: Melcloud
  readonly requests: WireRequest[]
}> => {
  const requests = stageWire(options)
  const melcloud = await openMelcloud(
    { ...toMelcloudOptions(env), ...HOME_ONLY },
    AbortSignal.timeout(5000),
  )
  return { melcloud, requests }
}

describe('mELCloud Home on the runtime of the connector', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await env.SESSION_KV.delete('melcloud:home')
  })

  it('should sign in from the credentials, hop by hop, and keep the session', async () => {
    const { melcloud, requests } = await open()

    expect(melcloud.accounts.home).toBe('signed_in')
    expect(requests.map(({ path }) => path)).toStrictEqual([
      '/connect/par',
      '/connect/authorize',
      '/login',
      '/login',
      '/signin-oidc-meu',
      '/connect/token',
      '/context',
    ])
    expect(listAtaZones(melcloud)).toStrictEqual([
      { id: 'homeBuildings_building-1', level: 0, name: 'Domicile' },
      { id: 'homeDevices_unit-1', level: 1, name: 'Chambre' },
    ])

    await melcloud.close()

    const stored = await env.SESSION_KV.get('melcloud:home')

    expect(stored).not.toBeNull()
    expect(stored).not.toContain('access-token')
  })

  it('should resume the stored session with one request', async () => {
    const first = await open()
    await first.melcloud.close()

    const { melcloud, requests } = await open()

    expect(melcloud.accounts.home).toBe('signed_in')
    expect(requests.map(({ path }) => path)).toStrictEqual(['/context'])
  })

  it('should read and write a unit', async () => {
    const { melcloud, requests } = await open()

    await expect(
      readAtaGroup(melcloud, 'homeDevices_unit-1'),
    ).resolves.toMatchObject({
      state: { fanSpeed: 'auto', operationMode: 'heat', setTemperature: 21 },
    })

    await writeAtaGroup(melcloud, {
      update: { setTemperature: 22.5 },
      zoneId: 'homeDevices_unit-1',
    })

    expect(requests.at(-2)).toMatchObject({
      body: { setTemperature: 22.5 },
      method: 'PUT',
      path: '/monitor/ataunit/unit-1',
    })
  })

  it('should read a sign-in MELCloud fails as signed out, and close', async () => {
    const { melcloud } = await open({ homeSignInStatus: 500 })

    expect(melcloud.accounts.home).toBe('signed_out')
    expect(listAtaZones(melcloud)).toStrictEqual([])
    await expect(melcloud.close()).resolves.toBeUndefined()
  })
})
