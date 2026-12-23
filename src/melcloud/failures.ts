// What a caller is told of a zone whose account is not signed in, in the
// order it needs it: which account, what that costs (the zone is out of
// reach), that the zone is NOT gone (a caller that remembers a zone keeps
// it, where "no such zone" tells it to choose another), and what brings
// it back. True of an account MELCloud refused or did not answer for, and
// of one the connector holds no credentials for.
const toOutOfReach = (zoneId: string, accounts: readonly string[]): string => {
  const isSeveral = accounts.length > 1
  return `${accounts.join(' and ')} ${isSeveral ? 'are' : 'is'} not signed in, so zone "${zoneId}" is out of reach for now. The zone is not gone: it comes back with its ${isSeveral ? 'accounts' : 'account'}`
}

/**
 * The zone asked for belongs to an account that is not signed in for this
 * request: MELCloud refused its sign-in or did not answer in time, or the
 * connector holds no credentials for it. The zone is not gone: it comes
 * back with its account.
 */
export class AccountNotSignedInError extends Error {
  public override readonly name = 'AccountNotSignedInError'

  /**
   * Names the accounts the zone waits for.
   * @param zoneId - The zone id that is out of reach.
   * @param accounts - The accounts that are not signed in, by name.
   * @param options - What the error carries beyond its message.
   */
  public constructor(
    zoneId: string,
    accounts: readonly string[],
    options?: ErrorOptions,
  ) {
    super(toOutOfReach(zoneId, accounts), options)
  }
}
