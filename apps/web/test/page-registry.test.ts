import { describe, expect, it } from "vitest"

import { PAGE_IDS } from "@workspace/api/page-access"

import {
  NAV_SECTIONS,
  PAGE_DEFINITIONS,
  pageById,
  pageForPathname,
} from "@/pages/registry"

describe("page registry", () => {
  it("lists the five governed pages in navigation order", () => {
    expect(PAGE_DEFINITIONS.map((page) => page.id)).toEqual([
      "dashboard",
      "tasks",
      "users",
      "roles",
      "settings",
    ])
  })

  it("keeps the registry ids in lockstep with the shared Page slugs", () => {
    expect(PAGE_DEFINITIONS.map((page) => page.id)).toEqual([...PAGE_IDS])
  })

  it("assigns each page its route, label key, section, and order", () => {
    expect(
      PAGE_DEFINITIONS.map(({ id, path, labelKey, section, order }) => ({
        id,
        path,
        labelKey,
        section,
        order,
      }))
    ).toEqual([
      {
        id: "dashboard",
        path: "/dashboard",
        labelKey: "shell.nav.dashboard",
        section: null,
        order: 0,
      },
      {
        id: "tasks",
        path: "/tasks",
        labelKey: "shell.nav.tasks",
        section: "manage",
        order: 1,
      },
      {
        id: "users",
        path: "/users",
        labelKey: "shell.nav.users",
        section: "manage",
        order: 2,
      },
      {
        id: "roles",
        path: "/roles",
        labelKey: "shell.nav.roles",
        section: "manage",
        order: 3,
      },
      {
        id: "settings",
        path: "/settings",
        labelKey: "shell.nav.settings",
        section: "preferences",
        order: 4,
      },
    ])
  })

  it("gives every page a distinct icon component", () => {
    const icons = PAGE_DEFINITIONS.map((page) => page.icon)

    for (const icon of icons) {
      expect(icon).toBeTruthy()
    }
    expect(new Set(icons).size).toBe(PAGE_DEFINITIONS.length)
  })

  it("groups the sidebar sections from the registry", () => {
    expect(NAV_SECTIONS).toEqual([
      {
        key: "manage",
        labelKey: "shell.section.manage",
        pageIds: ["tasks", "users", "roles"],
      },
      {
        key: "preferences",
        labelKey: "shell.section.preferences",
        pageIds: ["settings"],
      },
    ])
  })

  it.each([
    ["/dashboard", "dashboard"],
    ["/dashboard/", "dashboard"],
    ["/dashboard/anything", "dashboard"],
    ["/tasks", "tasks"],
    ["/tasks/123", "tasks"],
    ["/tasks/123/edit", "tasks"],
    ["/users/abc", "users"],
    ["/roles/abc", "roles"],
    ["/settings/theme", "settings"],
  ])("resolves %s to the %s page", (pathname, id) => {
    expect(pageForPathname(pathname)?.id).toBe(id)
  })

  it.each([
    "/",
    "",
    "/profile",
    "/pages",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/tasksx",
    "/unknown",
  ])("resolves %s to no governed page", (pathname) => {
    expect(pageForPathname(pathname)).toBeUndefined()
  })

  it("resolves a page by id", () => {
    expect(pageById("dashboard").path).toBe("/dashboard")
    expect(pageById("tasks").labelKey).toBe("shell.nav.tasks")
    expect(pageById("settings").section).toBe("preferences")
  })

  it("throws for an unknown page id", () => {
    expect(() => pageById("nope" as never)).toThrow()
  })
})
