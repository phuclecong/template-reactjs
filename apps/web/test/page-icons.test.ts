import { describe, expect, it } from "vitest"

import { PAGE_ICON_NAMES } from "@workspace/api/page-definition"

import { PAGE_ICONS, pageIcon } from "@/pages/page-icons"

describe("page icon map", () => {
  it("maps every allowlisted icon name to a component", () => {
    for (const name of PAGE_ICON_NAMES) {
      expect(PAGE_ICONS[name]).toBeTruthy()
    }
    expect(Object.keys(PAGE_ICONS)).toHaveLength(PAGE_ICON_NAMES.length)
  })

  it("returns a neutral fallback for a name outside the allowlist", () => {
    const fallback = pageIcon("not-a-real-icon")

    expect(fallback).toBeTruthy()
    expect(fallback).toBe(pageIcon(undefined))
    expect(fallback).toBe(pageIcon(null))
  })
})
