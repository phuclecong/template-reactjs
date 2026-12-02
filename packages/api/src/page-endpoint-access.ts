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
import { pageAccessOf, pageDefinitionExists } from "./page-service"
import { getUserByAccessToken } from "./service"

/** The endpoint a handler is authorizing: an HTTP method and request path. */
export interface EndpointRequestTarget {
  method: string
  path: string
}

/**
 * The result shared by every Page guard: the authenticated actor, or the
 * response that denies the request. Static System Page guards and endpoint
 * claims both narrow this one shape.
 */
export type ActorGuard = { actor: UserEntity } | { response: Response }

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
 * True outside a production build. Node (the smoke tests, the API package)
 * reports it through `NODE_ENV`; Vite reports it through `import.meta.env`.
 * The reads are defensive so the module still bundles for either target.
 */
function isDevelopmentEnvironment(): boolean {
  const nodeEnv = (
    globalThis as { process?: { env?: { NODE_ENV?: string } } }
  ).process?.env?.NODE_ENV
  if (nodeEnv === "production") return false

  const viteEnv = (
    import.meta as ImportMeta & { env?: { PROD?: boolean; DEV?: boolean } }
  ).env
  if (viteEnv?.PROD === true) return false
  return true
}

const warnedOrphanSlugs = new Set<string>()

/** Clears the once-per-slug orphan warnings; tests reset this between cases. */
export function resetOrphanManifestWarnings(): void {
  warnedOrphanSlugs.clear()
}

/**
 * Warns once per slug when a manifest claim points at a Page definition that
 * does not exist. The database is authoritative for Page existence, so the
 * claim is ignored and the endpoint stays closed (ADR-0028).
 */
function warnAboutOrphanClaim(pageSlug: string): void {
  if (!isDevelopmentEnvironment()) return
  if (warnedOrphanSlugs.has(pageSlug)) return
  warnedOrphanSlugs.add(pageSlug)
  console.warn(
    `Page manifest "${pageSlug}" has no Page definition; its endpoint claims grant nothing (ADR-0028).`
  )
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

    // A claim only grants while its Page definition exists, so a deleted Page
    // (or a manifest shipped before its definition) fails closed. The warning
    // is a development aid, never a grant.
    if (!pageDefinitionExists(claim.pageSlug)) {
      warnAboutOrphanClaim(claim.pageSlug)
      return false
    }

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
): ActorGuard {
  const actor = getUserByAccessToken(bearerToken(request))
  if (!actor) return { response: unauthorized() }
  if (!endpointAllows(actor, target, requiredLevel)) {
    return { response: forbidden() }
  }
  return { actor }
}
