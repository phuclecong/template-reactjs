export interface TokenClaims {
  sub: string
  /**
   * The Role ids the User held when the token was issued. Required: a token
   * without a valid array is rejected, so sessions issued before Role sets are
   * invalid and the holder re-authenticates.
   */
  roleIds: string[]
  type: "access" | "refresh"
  /**
   * The User's password version when the token was issued. An absent claim is
   * a legacy token and reads as zero, so seeded and pre-field sessions keep
   * working until the User's password changes.
   */
  passwordVersion?: number
}

function base64UrlEncode(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function base64UrlDecode(input: string): string {
  const binary = atob(input.replace(/-/g, "+").replace(/_/g, "/"))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

/**
 * Signs a mock bearer token. This is intentionally NOT a cryptographically
 * signed JWT: the mock only needs to round-trip the user id and Role set so the
 * handlers can resolve the caller. The FastAPI backend will issue real JWTs.
 */
export function signToken(claims: TokenClaims): string {
  return `mock.${base64UrlEncode(JSON.stringify(claims))}`
}

export function verifyToken(token: string): TokenClaims | null {
  if (!token.startsWith("mock.")) return null
  try {
    const claims = JSON.parse(base64UrlDecode(token.slice(5))) as TokenClaims
    if (
      typeof claims.sub !== "string" ||
      (claims.type !== "access" && claims.type !== "refresh")
    ) {
      return null
    }
    // The Role set claim is required and non-empty: every User holds at least
    // one Role. A missing claim is a pre-change token and must not resolve; an
    // empty array, a non-array, or a non-string element is malformed.
    if (
      !Array.isArray(claims.roleIds) ||
      claims.roleIds.length === 0 ||
      !claims.roleIds.every((roleId) => typeof roleId === "string")
    ) {
      return null
    }
    // An absent version is a legacy token and reads as zero; a present but
    // non-numeric version is malformed and must not resolve.
    if (
      claims.passwordVersion !== undefined &&
      typeof claims.passwordVersion !== "number"
    ) {
      return null
    }
    return { ...claims, passwordVersion: claims.passwordVersion ?? 0 }
  } catch {
    return null
  }
}
