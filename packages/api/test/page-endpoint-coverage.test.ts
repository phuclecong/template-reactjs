import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"
import { parse } from "yaml"

import { PAGE_ENDPOINTS } from "../src/generated/page-endpoints"
import { endpointPatternKey } from "../src/page-endpoint-manifest"

/**
 * Claim coverage against the OpenAPI contract (ADR-0028).
 *
 * Every operation must have exactly one authorization story:
 * - a matching Custom Page manifest claim (the generated artifact), or
 * - an explicit static guard, documented below.
 *
 * Shared endpoints are the deliberate exception: they are statically guarded
 * *and* claimed by a Custom Page, so either side may grant.
 *
 * Paths in `openapi.yaml` omit the `/api` mount prefix that the mock and the
 * manifests use; the helpers here add it. Parameter segments (`{id}`) collapse
 * to `*`, so the two spellings match. The test never asserts artifact order.
 */

interface StaticGuard {
  method: string
  path: string
  guard: string
  /** A Custom Page manifest also claims this endpoint (either may grant). */
  shared?: boolean
}

// `GET /api/tasks/{id}` (the Tasks manifest claim plus its handler) was added
// by #158 to close a previously unguarded OpenAPI operation that this coverage
// test surfaced. It exists to remove that authorization hole, not as new
// product scope.

const STATIC_GUARDS: readonly StaticGuard[] = [
  // Authentication. Public operations authorize through their own credential
  // (password, Google ID token, or refresh token).
  { method: "POST", path: "/api/auth/register", guard: "public" },
  { method: "POST", path: "/api/auth/login", guard: "public" },
  { method: "POST", path: "/api/auth/google", guard: "public" },
  { method: "POST", path: "/api/auth/refresh", guard: "public" },
  { method: "POST", path: "/api/auth/forgot-password", guard: "public" },
  { method: "POST", path: "/api/auth/reset-password", guard: "public" },

  // Authenticated self-service: any valid session may act on itself.
  { method: "POST", path: "/api/auth/logout", guard: "authenticated-self" },
  { method: "GET", path: "/api/users/me", guard: "authenticated-self" },
  { method: "PATCH", path: "/api/users/me", guard: "authenticated-self" },
  { method: "PUT", path: "/api/password", guard: "authenticated-self" },

  // Users administration keeps its static System Page guard.
  { method: "PUT", path: "/api/users/{id}/roles", guard: "System Users edit" },
  { method: "DELETE", path: "/api/users/{id}", guard: "System Users edit" },

  // Catalogue reads are auxiliary, so a matching Custom Page claim may also
  // grant them (ADR-0028 shared endpoints).
  {
    method: "GET",
    path: "/api/users",
    guard: "System Users view or a matching Custom Page claim",
    shared: true,
  },
  {
    method: "GET",
    path: "/api/roles",
    guard: "System Roles view or System Users view (or a matching claim)",
  },
  { method: "GET", path: "/api/roles/{id}", guard: "System Roles view" },

  // Roles administration keeps its static System Page guard.
  { method: "POST", path: "/api/roles", guard: "System Roles edit" },
  { method: "PATCH", path: "/api/roles/bulk", guard: "System Roles edit" },
  { method: "POST", path: "/api/roles/bulk-delete", guard: "System Roles edit" },
  { method: "PATCH", path: "/api/roles/{id}", guard: "System Roles edit" },
  { method: "DELETE", path: "/api/roles/{id}", guard: "System Roles edit" },

  // Page administration is authenticated management: any caller for the list,
  // only Administrators for creation, and an Administrator or that Page's
  // Page admin for a single Page.
  { method: "GET", path: "/api/pages", guard: "authenticated list" },
  { method: "POST", path: "/api/pages", guard: "Administrator only" },
  { method: "GET", path: "/api/pages/{id}", guard: "Administrator or Page admin" },
  {
    method: "PATCH",
    path: "/api/pages/{id}",
    guard: "Administrator or Page admin",
  },
  {
    method: "PUT",
    path: "/api/pages/{id}",
    guard: "Administrator or Page admin",
  },
  {
    method: "DELETE",
    path: "/api/pages/{id}",
    guard: "Administrator only; rejects System and Home Pages",
  },
]

const OPENAPI_METHODS = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
] as const

interface OpenApiOperation {
  method: string
  path: string
}

function keyForOpenApiOperation(operation: OpenApiOperation): string {
  return endpointPatternKey(operation.method, `/api${operation.path}`)
}

/** Enumerates every method declared under `paths` in the checked-in contract. */
function openApiOperations(): OpenApiOperation[] {
  const source = readFileSync(
    new URL("../openapi.yaml", import.meta.url),
    "utf8"
  )
  const document = parse(source) as {
    paths?: Record<string, Record<string, unknown>>
  }
  const operations: OpenApiOperation[] = []
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const method of OPENAPI_METHODS) {
      if (pathItem[method] === undefined) continue
      operations.push({ method: method.toUpperCase(), path })
    }
  }
  return operations
}

describe("endpoint claim coverage", () => {
  const operations = openApiOperations()
  const staticGuards = new Map(
    STATIC_GUARDS.map((entry) => [
      endpointPatternKey(entry.method, entry.path),
      entry,
    ])
  )
  const claimingPagesByKey = new Map<string, string[]>()
  for (const claim of PAGE_ENDPOINTS) {
    const key = endpointPatternKey(claim.method, claim.path)
    claimingPagesByKey.set(key, [
      ...(claimingPagesByKey.get(key) ?? []),
      claim.pageSlug,
    ])
  }

  it("classifies every OpenAPI operation exactly once", () => {
    const unclassified: string[] = []
    const doubleClassified: string[] = []

    for (const operation of operations) {
      const key = keyForOpenApiOperation(operation)
      const hasClaim = claimingPagesByKey.has(key)
      const staticGuard = staticGuards.get(key)

      if (staticGuard?.shared) {
        // Shared endpoints must keep both arms: a static System guard and a
        // Custom Page claim.
        if (!hasClaim) {
          unclassified.push(
            `${operation.method} ${operation.path}: shared guard has no manifest claim`
          )
        }
        continue
      }
      if (staticGuard) {
        if (hasClaim) {
          doubleClassified.push(`${operation.method} ${operation.path}`)
        }
        continue
      }
      if (!hasClaim) unclassified.push(`${operation.method} ${operation.path}`)
    }

    expect({ unclassified, doubleClassified }).toEqual({
      unclassified: [],
      doubleClassified: [],
    })
  })

  it("points every manifest claim at a documented OpenAPI operation", () => {
    const operationKeys = new Set(operations.map(keyForOpenApiOperation))
    const orphanedClaims = PAGE_ENDPOINTS.filter(
      (claim) =>
        !operationKeys.has(endpointPatternKey(claim.method, claim.path))
    ).map((claim) => `${claim.pageSlug}: ${claim.method} ${claim.path}`)

    expect(orphanedClaims).toEqual([])
  })

  it("documents a real OpenAPI operation for every static guard", () => {
    const operationKeys = new Set(operations.map(keyForOpenApiOperation))
    const staleGuards = STATIC_GUARDS.filter(
      (entry) => !operationKeys.has(endpointPatternKey(entry.method, entry.path))
    ).map((entry) => `${entry.method} ${entry.path}`)

    expect(staleGuards).toEqual([])
  })
})
