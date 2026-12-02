import { describe, expect, it } from "vitest"

import {
  PAGE_MANIFEST_SLUGS,
  hasPageComponent,
  hasPageManifest,
  loadPageComponent,
} from "@/pages/page-components"

describe("page component map", () => {
  it.each(["dashboard", "tasks", "reports", "users", "roles", "settings"])(
    "maps the %s Page directory to a lazy component",
    (slug) => {
      expect(hasPageComponent(slug)).toBe(true)
    }
  )

  it.each(["auth", "no-access", "page-admin", "profile", "pages", "nope"])(
    "does not treat %s as a Page component directory",
    (slug) => {
      expect(hasPageComponent(slug)).toBe(false)
    }
  )

  it("loads a Page component as the default export lazy expects", async () => {
    const module = await loadPageComponent("dashboard")

    expect(typeof module.default).toBe("function")
  })

  it("rejects an unknown slug instead of loading an unrelated module", () => {
    expect(() => loadPageComponent("nope")).toThrow(/No Page component/)
    expect(() => loadPageComponent("toString")).toThrow(/No Page component/)
  })

  it("reports manifest presence from page.config.ts files", () => {
    // Dashboard and Tasks are Custom Pages and ship manifests; the System
    // Pages keep static guards instead. `reports` is the e2e publishing
    // fixture and ships an empty (zero-claim) manifest.
    expect(PAGE_MANIFEST_SLUGS).toEqual(
      new Set(["dashboard", "tasks", "reports"])
    )
    expect(hasPageManifest("dashboard")).toBe(true)
    expect(hasPageManifest("tasks")).toBe(true)
    expect(hasPageManifest("reports")).toBe(true)
    expect(hasPageManifest("users")).toBe(false)
  })
})
