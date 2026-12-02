/**
 * Runtime endpoint authorization from Page manifests (ADR-0028).
 *
 * A Custom Page's manifest claims the endpoints its Page grants. The build
 * emits those claims into the API-owned `PAGE_ENDPOINTS` artifact, and this
 * module turns them into an authorization decision:
 *
 * 1. No session -> 401.
 * 2. Any matching claim (method + wildcard path) whose Page still exists and
 *    whose effective access grants the required level -> the actor.
 * 3. Otherwise -> 403.
 *
 * Claims only grant while their Page definition exists, so deleting a Page
 * fails closed. This module is browser-safe like the other data modules: it
 * must not import web code or `node:fs`.
 */

import type { UserEntity } from "./collections"
import { PAGE_ENDPOINTS } from "./generated/page-endpoints"
import {
  endpointPatternMatches,
  type EndpointLevel,
} from "./page-endpoint-manifest"
import { pageAccessOf } from "./page-service"
import { getUserByAccessToken } from "./service"

/** The endpoint a handler is authorizing: an HTTP method and request path. */
export interface EndpointRequestTarget {
  method: string
  path: string
}

/** The result shape shared with the static Page guards. */
export type EndpointGuard = { actor: UserEntity } | { response: Response }

function unauthorized(): Response {
  return Response.json(
    { code: "unauthorized", message: "Authentication required." },
    { status: 401 }
  )
}

function forbidden(): Response {
  return Response.json(
    { code: "forbidden", message: "You do not have access to this Page." },
    { status: 403 }
  )
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization")
  return header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null
}

/**
 * True when any matching claim's Page grants `requiredLevel` to `actor`.
 *
 * A claim declared at `edit` also satisfies a `view` requirement. The Page's
 * effective access is evaluated at the claim's declared level, so an `edit`
 * claim never lets a view-only permission write.
 */
export function endpointAllows(
  actor: UserEntity,
  target: EndpointRequestTarget,
  requiredLevel: EndpointLevel
): boolean {
  const method = target.method.toUpperCase()
  const accessOf = pageAccessOf(actor)

  return PAGE_ENDPOINTS.some((claim) => {
    if (claim.method.toUpperCase() !== method) return false
    if (!endpointPatternMatches(claim.path, target.path)) return false
    if (requiredLevel === "edit" && claim.level !== "edit") return false

    const access = accessOf(claim.pageSlug)
    return claim.level === "edit" ? access.edit : access.view
  })
}

/**
 * Authorizes a request against the generated Page endpoint claims. Returns the
 * authenticated actor when allowed, or a 401/403 response.
 */
export function requireEndpoint(
  request: Request,
  target: EndpointRequestTarget,
  requiredLevel: EndpointLevel
): EndpointGuard {
  const actor = getUserByAccessToken(bearerToken(request))
  if (!actor) return { response: unauthorized() }
  if (!endpointAllows(actor, target, requiredLevel)) {
    return { response: forbidden() }
  }
  return { actor }
}
