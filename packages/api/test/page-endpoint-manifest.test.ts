import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import {
  collectEndpointClaims,
  endpointPatternMatches,
  isArtifactFresh,
  normalizeEndpointPath,
  renderPageEndpointsArtifact,
  validatePageManifests,
  type ManifestEndpointClaim,
  type PageManifestInput,
} from "../src/page-endpoint-manifest"

function manifest(
  directory: string,
  endpoints: ManifestEndpointClaim[],
  slug = directory
): PageManifestInput {
  return { directory, slug, endpoints }
}

describe("endpoint path matching", () => {
  it("ignores a query string and trailing slashes", () => {
    expect(normalizeEndpointPath("/api/tasks/?q=author")).toBe("/api/tasks")
    expect(endpointPatternMatches("/api/tasks", "/api/tasks/?q=author")).toBe(
      true
    )
  })

  it("treats {param} and :param segments as wildcards", () => {
    expect(
      endpointPatternMatches("/api/tasks/{id}", "/api/tasks/tsk_001")
    ).toBe(true)
    expect(endpointPatternMatches("/api/tasks/:id", "/api/tasks/tsk_001")).toBe(
      true
    )
    expect(
      endpointPatternMatches("/api/tasks/{id}", "/api/tasks/tsk_001/comments")
    ).toBe(false)
  })

  it("requires the same number of segments and an exact literal match", () => {
    expect(endpointPatternMatches("/api/users", "/api/roles")).toBe(false)
    expect(endpointPatternMatches("/api/tasks", "/api/tasks/bulk")).toBe(false)
  })
})

describe("Page manifest validation", () => {
  it("accepts manifests whose slug matches their directory", () => {
    expect(
      validatePageManifests([
        manifest("tasks", [
          { method: "GET", path: "/api/tasks", level: "view" },
        ]),
      ])
    ).toEqual([])
  })

  it("rejects a slug that differs from its directory", () => {
    const errors = validatePageManifests([
      manifest(
        "dashboard",
        [{ method: "GET", path: "/api/dashboard/summary", level: "view" }],
        "tasks"
      ),
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("dashboard")
    expect(errors[0]).toContain("tasks")
  })

  it("rejects a duplicate claim within one manifest", () => {
    const errors = validatePageManifests([
      manifest("tasks", [
        { method: "GET", path: "/api/tasks", level: "view" },
        { method: "GET", path: "/api/tasks", level: "view" },
      ]),
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("duplicate")
  })

  it("rejects a duplicate claim declared with a different parameter syntax", () => {
    const errors = validatePageManifests([
      manifest("tasks", [
        { method: "PATCH", path: "/api/tasks/{id}", level: "edit" },
        { method: "PATCH", path: "/api/tasks/:id", level: "edit" },
      ]),
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("duplicate")
  })

  it("allows the same method and path at the same level across manifests", () => {
    expect(
      validatePageManifests([
        manifest("dashboard", [
          { method: "GET", path: "/api/events", level: "view" },
        ]),
        manifest("tasks", [
          { method: "GET", path: "/api/events", level: "view" },
        ]),
      ])
    ).toEqual([])
  })

  it("rejects the same method and path claimed at different levels", () => {
    const errors = validatePageManifests([
      manifest("dashboard", [
        { method: "GET", path: "/api/events", level: "view" },
      ]),
      manifest("tasks", [
        { method: "GET", path: "/api/events", level: "edit" },
      ]),
    ])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("GET /api/events")
    expect(errors[0]).toContain("view")
    expect(errors[0]).toContain("edit")
  })

  it("rejects an invalid method, level, or path shape", () => {
    // Manifests are untrusted input at the generator boundary, so an invalid
    // level can reach validation despite the TypeScript shape.
    const invalidClaims = [
      { method: "FETCH", path: "/api/tasks", level: "view" },
      { method: "GET", path: "api/tasks", level: "view" },
      { method: "GET", path: "/api/tasks", level: "write" },
    ] as unknown as ManifestEndpointClaim[]

    const errors = validatePageManifests([manifest("tasks", invalidClaims)])
    expect(errors).toHaveLength(3)
  })
})

describe("generated endpoint artifact", () => {
  it("collects every manifest's claims with its page slug", () => {
    const claims = collectEndpointClaims([
      manifest("dashboard", [
        { method: "GET", path: "/api/events", level: "view" },
      ]),
      manifest("tasks", [
        { method: "GET", path: "/api/events", level: "view" },
        { method: "GET", path: "/api/tasks", level: "view" },
      ]),
    ])

    expect(claims).toEqual(
      expect.arrayContaining([
        {
          pageSlug: "dashboard",
          method: "GET",
          path: "/api/events",
          level: "view",
        },
        {
          pageSlug: "tasks",
          method: "GET",
          path: "/api/events",
          level: "view",
        },
        {
          pageSlug: "tasks",
          method: "GET",
          path: "/api/tasks",
          level: "view",
        },
      ])
    )
    // Shared endpoints are represented once per claiming Page, not deduped.
    expect(claims).toHaveLength(3)
  })

  it("detects a stale checked-in artifact", () => {
    const fresh = collectEndpointClaims([
      manifest("tasks", [{ method: "GET", path: "/api/tasks", level: "view" }]),
    ])
    const stale = collectEndpointClaims([
      manifest("tasks", [
        { method: "GET", path: "/api/tasks", level: "view" },
        { method: "POST", path: "/api/tasks", level: "edit" },
      ]),
    ])

    const freshSource = renderPageEndpointsArtifact(fresh)
    expect(isArtifactFresh(freshSource, freshSource)).toBe(true)
    expect(
      isArtifactFresh(freshSource, renderPageEndpointsArtifact(stale))
    ).toBe(false)
  })
})

describe("checked-in page endpoints artifact", () => {
  const scriptPath = fileURLToPath(
    new URL("../scripts/generate-page-endpoints.mjs", import.meta.url)
  )

  it("is fresh with respect to the Page manifests", () => {
    // The generator re-reads every manifest, validates the claims, renders the
    // artifact in memory, and exits non-zero when the checked-in file differs.
    expect(() =>
      execFileSync(process.execPath, [scriptPath, "--check"], {
        stdio: "pipe",
      })
    ).not.toThrow()
  })
})
