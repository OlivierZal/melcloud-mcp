/**
 * What a grant carries about the GitHub account that signed in: the
 * numeric id the allow-list is checked against, and the login a person
 * recognizes.
 */
export interface Props {
  readonly githubId: number
  readonly login: string
}

/**
 * Whether what the OAuth provider read from a grant is what this server
 * stores in one.
 * @param value - The props of the grant behind a request.
 * @returns Whether the value is a {@link Props}.
 */
export const isProps = (value: unknown): value is Props =>
  typeof value === 'object' &&
  value !== null &&
  'githubId' in value &&
  typeof value.githubId === 'number' &&
  'login' in value &&
  typeof value.login === 'string'

/**
 * Whether a GitHub account is the one this connector was set up for. The
 * account is named by its numeric id: a login can be renamed, and taken up
 * again by someone else.
 * @param githubId - The numeric id of the account that signed in.
 * @param allowedId - The id the configuration allows, as it is written
 * there.
 * @returns Whether the account is let in.
 */
export const isAllowedUser = (githubId: number, allowedId: string): boolean =>
  allowedId !== '' && String(githubId) === allowedId
