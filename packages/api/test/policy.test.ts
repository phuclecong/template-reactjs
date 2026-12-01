import { describe, expect, it } from "vitest"

import {
  ADMIN_ROLE_ID,
  MEMBER_ROLE_ID,
  SYSTEM_ROLE_IDS,
  holdsRole,
  isAdministratorRole,
  isAdministratorRoles,
  isSystemRole,
} from "../src/policy"

describe("role policy", () => {
  it("pins the two seeded System Role ids", () => {
    expect(ADMIN_ROLE_ID).toBe("rol_admin")
    expect(MEMBER_ROLE_ID).toBe("rol_member")
    expect(SYSTEM_ROLE_IDS).toEqual(["rol_admin", "rol_member"])
  })

  it("recognizes the Administrator System Role", () => {
    expect(isAdministratorRole(ADMIN_ROLE_ID)).toBe(true)
    expect(isAdministratorRole(MEMBER_ROLE_ID)).toBe(false)
    expect(isAdministratorRole("rol_developer")).toBe(false)
  })

  it("recognizes every System Role and nothing else", () => {
    expect(SYSTEM_ROLE_IDS.every((roleId) => isSystemRole(roleId))).toBe(true)
    expect(isSystemRole("rol_developer")).toBe(false)
    expect(isSystemRole("")).toBe(false)
  })

  describe("over a Role set", () => {
    it("holds a Role when any member matches", () => {
      expect(holdsRole([MEMBER_ROLE_ID, ADMIN_ROLE_ID], ADMIN_ROLE_ID)).toBe(
        true
      )
      expect(holdsRole([MEMBER_ROLE_ID], ADMIN_ROLE_ID)).toBe(false)
      expect(holdsRole([], ADMIN_ROLE_ID)).toBe(false)
    })

    it("is an Administrator when the set holds the Administrator Role", () => {
      expect(isAdministratorRoles([ADMIN_ROLE_ID])).toBe(true)
      expect(isAdministratorRoles([MEMBER_ROLE_ID, ADMIN_ROLE_ID])).toBe(true)
      expect(isAdministratorRoles([MEMBER_ROLE_ID, "rol_developer"])).toBe(
        false
      )
      expect(isAdministratorRoles([])).toBe(false)
    })
  })
})
