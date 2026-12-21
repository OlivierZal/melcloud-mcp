/**
 * What a failure says: an error's message, a thrown text as it is, and
 * anything else as JSON rather than as "[object Object]".
 * @param error - What was thrown.
 * @returns The text to answer with.
 */
export const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message
  }
  return typeof error === 'string' ? error : JSON.stringify(error)
}

// A fan-out's failures leaf by leaf, a fan-out nested in another (the units
// of a merged house's Home building) included.
const toFailures = (error: unknown): unknown[] =>
  error instanceof AggregateError
    ? error.errors.flatMap((failure: unknown) => toFailures(failure))
    : [error]

/**
 * A failure, or each of a fan-out's, named after the account it failed on.
 * A fan-out keeps its own message.
 * @param error - What a write to one account threw.
 * @param account - The name a person knows the account under.
 * @returns The failure, its message (or each leaf's) opening on the account.
 */
export const labelFailure = (error: unknown, account: string): Error =>
  error instanceof AggregateError
    ? new AggregateError(
        error.errors.map((failure: unknown) => labelFailure(failure, account)),
        error.message,
      )
    : new Error(`${account}: ${getErrorMessage(error)}`, { cause: error })

/**
 * A group write's failure as ONE message: a fan-out (both accounts of a
 * merged house, several units of a Home building) names each distinct
 * reason once, since a tool answers with a message alone.
 * @param error - What the group write threw.
 * @returns The error to answer with.
 */
export const toWriteFailure = (error: unknown): Error => {
  if (!(error instanceof AggregateError)) {
    return error instanceof Error ? error : new Error(getErrorMessage(error))
  }
  const messages = new Set(
    toFailures(error).map((failure) => getErrorMessage(failure)),
  )
  return new Error(`${error.message}: ${[...messages].join('; ')}`, {
    cause: error,
  })
}
