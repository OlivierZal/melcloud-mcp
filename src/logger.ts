import type { Logger } from '@olivierzal/melcloud-api'

/**
 * Where the MELCloud SDK's lines go on a Worker, whose only log sink is
 * `console`: a failure is kept, the routine line of each request is not.
 */
export const logger: Logger = {
  /**
   * Keeps a failure line.
   * @param data - What the SDK wrote.
   */
  error: (...data: unknown[]): void => {
    console.error(...data)
  },
  /**
   * Drops a routine line.
   */
  log: (): void => {
    // Workers Logs keeps what `console` receives: one line per MELCloud
    // request is not worth keeping.
  },
}
