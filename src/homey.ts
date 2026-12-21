import type { Logger } from '@olivierzal/melcloud-api'

// How long Homey's relay is given to answer, before the notice is given
// up.
const NOTICE_TIMEOUT_MS = 5000

// Sends the notice and lets go of what Homey answers, unread: what Homey
// answered when it did not take it, nothing when it did. No redirect is
// followed: it would carry the address on, over http perhaps.
const send = async (url: string): Promise<string | null> => {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(NOTICE_TIMEOUT_MS),
  })
  await response.body?.cancel()
  return response.ok ? null : `it answered ${String(response.status)}`
}

// Why Homey was not told, nothing when it was. A failure's message may
// hold the address it was sent to: its name alone is kept.
const toFailure = async (url: string): Promise<string | null> => {
  try {
    return await send(url)
  } catch (error) {
    return error instanceof Error ? error.name : 'an unknown failure'
  }
}

/**
 * Tells Homey that a write went to MELCloud, for it to read MELCloud again
 * now rather than at its next sync: one GET to the address of a Flow's
 * webhook trigger, which starts the Flow and carries nothing else. The
 * address holds the Homey's id and the Flow's event name, both the owner's
 * secret: it is called over https alone, with no redirect followed, and no
 * line names it. A failure only costs the wait for Homey's own sync: it is
 * written by its status or its name, and not retried.
 * @param url - The address of the Flow's webhook trigger. None, or an empty
 * one, tells no one.
 * @param logger - Where a failure is written.
 */
export const notifyHomey = async (
  url: string | undefined,
  logger: Logger,
): Promise<void> => {
  if (url === undefined || url === '') {
    return
  }
  if (URL.parse(url)?.protocol !== 'https:') {
    logger.error(
      'HOMEY_WEBHOOK_URL is no https address: Homey is told of no write',
    )
    return
  }
  const failure = await toFailure(url)
  if (failure !== null) {
    logger.error(`Homey was not told of a write: ${failure}`)
  }
}
