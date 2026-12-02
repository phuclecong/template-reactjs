/**
 * Shared, browser-safe vocabulary for Page endpoint claims (ADR-0028). It owns
 * the claim shape, the wildcard path matcher used by both the build-time
 * generator and the runtime resolver, the manifest validation rules, and the
 * deterministic renderer for the checked-in artifact.
 *
 * It must stay free of `node:fs` and any web import so the API, the MSW worker,
 * and the generator's pure validation tests can all load it.
 */

import {
  PAGE_ENDPOINT_METHODS,
  type PageEndpointLevel,
} from "./page-definition"

export type {
  PageEndpointClaim,
  PageEndpointLevel,
  PageEndpointMethod,
  PageManifest,
} from "./page-definition"

/** The level a Page grants for an endpoint. `edit` implies `view`. */
export type EndpointLevel = PageEndpointLevel

/** The HTTP verbs a manifest may claim. */
export const HTTP_METHODS = PAGE_ENDPOINT_METHODS

export type HttpMethod = (typeof HTTP_METHODS)[number]

/** One endpoint claim as declared inside a Page manifest. */
export interface ManifestEndpointClaim {
  method: string
  path: string
  level: EndpointLevel
}

/**
 * One Page manifest as the generator sees it: the directory that contains
 * `page.config.ts`, the slug the manifest declares, and its claims.
 */
export interface PageManifestInput {
  directory: string
  slug: string
  endpoints: readonly ManifestEndpointClaim[]
}

/** One claim in the generated API-owned artifact. */
export interface EndpointClaim {
  pageSlug: string
  method: string
  path: string
  level: EndpointLevel
}

/** True when `value` is one of the supported HTTP verbs, upper-case. */
export function isHttpMethod(value: unknown): value is HttpMethod {
  return (
    typeof value === "string" &&
    (HTTP_METHODS as readonly string[]).includes(value)
  )
}

/** True when `value` is a Page permission level. */
export function isEndpointLevel(value: unknown): value is EndpointLevel {
  return value === "view" || value === "edit"
}

/** True when a path segment is a `{name}` or `:name` wildcard. */
function isParameterSegment(segment: string): boolean {
  return /^\{[^/{}]+\}$/.test(segment) || /^:[^/]+$/.test(segment)
}

/**
 * Normalizes an endpoint path for matching: drops the query string and hash,
 * collapses surrounding whitespace, and removes a trailing slash (except for
 * the root). A full URL is reduced to its pathname.
 */
export function normalizeEndpointPath(path: string): string {
  const trimmed = path.trim()
  let pathname = trimmed
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname
    } catch {
      // Fall through with the raw value; matching will simply fail.
    }
  }
  pathname = pathname.split("#")[0]!.split("?")[0]!.trim()
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "")
  return pathname === "" ? "/" : pathname
}

function pathSegments(path: string): string[] {
  const normalized = normalizeEndpointPath(path)
  if (normalized === "/") return []
  return normalized.replace(/^\/+/, "").split("/")
}

/**
 * The structural key for a claim: method plus a path whose parameter segments
 * are all `*`, so `{id}` and `:id` collide. Used for duplicate and cross-Page
 * conflict detection.
 */
export function endpointPatternKey(method: string, path: string): string {
  const segments = pathSegments(path).map((segment) =>
    isParameterSegment(segment) ? "*" : segment
  )
  return `${method.toUpperCase()} /${segments.join("/")}`
}

/**
 * True when `pattern` (a manifest claim) matches `actualPath` (a request path).
 * The method is compared separately; query strings and trailing slashes are
 * ignored. Parameter segments match exactly one non-empty segment.
 */
export function endpointPatternMatches(
  pattern: string,
  actualPath: string
): boolean {
  const patternSegments = pathSegments(pattern)
  const actualSegments = pathSegments(actualPath)
  if (patternSegments.length !== actualSegments.length) return false
  return patternSegments.every((segment, index) => {
    const actual = actualSegments[index]!
    if (isParameterSegment(segment)) return actual.length > 0
    return segment === actual
  })
}

/**
 * Validates every manifest. Returns human-readable errors, or an empty array
 * when the set is valid. Rules:
 * 1. A manifest's slug must equal its directory name.
 * 2. A (method, path) pair may appear only once within a manifest.
 * 3. Across manifests the same (method, path) may only be claimed at one level.
 * 4. Methods are upper-case HTTP verbs, levels are `view`/`edit`, and paths are
 *    absolute with no query string.
 */
export function validatePageManifests(
  manifests: readonly PageManifestInput[]
): string[] {
  const errors: string[] = []
  const levelsByKey = new Map<
    string,
    { level: EndpointLevel; directory: string }
  >()

  for (const manifest of manifests) {
    const label = manifest.directory
    if (manifest.slug !== manifest.directory) {
      errors.push(
        `Page manifest "${label}": slug "${String(manifest.slug)}" does not match its directory "${label}".`
      )
    }

    const seen = new Set<string>()
    for (const endpoint of manifest.endpoints) {
      const { method, path, level } = endpoint
      if (!isHttpMethod(method)) {
        errors.push(
          `Page manifest "${label}": method "${String(method)}" must be an upper-case HTTP verb.`
        )
        continue
      }
      if (!isEndpointLevel(level)) {
        errors.push(
          `Page manifest "${label}": level "${String(level)}" for ${method} ${path} must be view or edit.`
        )
        continue
      }
      if (
        typeof path !== "string" ||
        !path.startsWith("/") ||
        path.includes("?") ||
        path.includes("#")
      ) {
        errors.push(
          `Page manifest "${label}": path "${String(path)}" must be an absolute path without a query string.`
        )
        continue
      }

      const key = endpointPatternKey(method, path)
      if (seen.has(key)) {
        errors.push(
          `Page manifest "${label}": duplicate claim ${method} ${path}.`
        )
        continue
      }
      seen.add(key)

      const previous = levelsByKey.get(key)
      if (previous === undefined) {
        levelsByKey.set(key, { level, directory: label })
      } else if (previous.level !== level) {
        errors.push(
          `Endpoint ${method} ${path} is claimed at ${previous.level} by "${previous.directory}" and at ${level} by "${label}".`
        )
      }
    }
  }

  return errors
}

function compareClaims(a: EndpointClaim, b: EndpointClaim): number {
  if (a.pageSlug !== b.pageSlug) return a.pageSlug < b.pageSlug ? -1 : 1
  if (a.method !== b.method) return a.method < b.method ? -1 : 1
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return 0
}

/**
 * Flattens validated manifests into the artifact's claim list. Shared endpoints
 * are kept once per claiming Page: each Page's grant is independent, so the
 * resolver must see every Page's claim.
 */
export function collectEndpointClaims(
  manifests: readonly PageManifestInput[]
): EndpointClaim[] {
  const claims: EndpointClaim[] = []
  for (const manifest of manifests) {
    for (const endpoint of manifest.endpoints) {
      claims.push({
        pageSlug: manifest.slug,
        method: endpoint.method.toUpperCase(),
        path: endpoint.path,
        level: endpoint.level,
      })
    }
  }
  return claims.sort(compareClaims)
}

/** Renders the checked-in TypeScript artifact from a claim list. */
export function renderPageEndpointsArtifact(
  claims: readonly EndpointClaim[]
): string {
  const sorted = [...claims].sort(compareClaims)
  const rows = sorted.map(
    (claim) =>
      `  { pageSlug: ${JSON.stringify(claim.pageSlug)}, method: ${JSON.stringify(claim.method)}, path: ${JSON.stringify(claim.path)}, level: ${JSON.stringify(claim.level)} },`
  )

  return [
    "// Generated by packages/api/scripts/generate-page-endpoints.mjs.",
    "// Do not edit by hand. Run `pnpm --filter @workspace/api generate:page-endpoints`.",
    "",
    'import type { EndpointLevel } from "../page-endpoint-manifest"',
    "",
    "export interface GeneratedPageEndpointClaim {",
    "  pageSlug: string",
    "  method: string",
    "  path: string",
    "  level: EndpointLevel",
    "}",
    "",
    "export const PAGE_ENDPOINTS: readonly GeneratedPageEndpointClaim[] = [",
    ...rows,
    "]",
    "",
  ].join("\n")
}

/** True when the checked-in artifact matches freshly generated source. */
export function isArtifactFresh(
  generatedSource: string,
  checkedInSource: string
): boolean {
  const normalize = (source: string) => source.replace(/\r\n/g, "\n")
  return normalize(generatedSource) === normalize(checkedInSource)
}
