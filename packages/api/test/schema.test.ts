import { describe, expect, it } from "vitest"

import {
  dueDateWriteSchema,
  roleRecordSchema,
  taskRecordSchema,
  userRecordSchema,
} from "../src/collections"

function record(dueDate: string | null | undefined) {
  return {
    id: "tsk_schema",
    title: "Schema fixture",
    status: "todo" as const,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    dueDate,
  }
}

describe("taskRecordSchema dueDate", () => {
  it("accepts an ISO 8601 UTC instant", () => {
    expect(
      taskRecordSchema.safeParse(record("2026-01-05T00:00:00.000Z")).success
    ).toBe(true)
  })

  it("accepts a legacy date-only record during migration", () => {
    expect(taskRecordSchema.safeParse(record("2026-01-05")).success).toBe(true)
  })

  it("accepts null and an omitted value", () => {
    expect(taskRecordSchema.safeParse(record(null)).success).toBe(true)
    expect(taskRecordSchema.safeParse(record(undefined)).success).toBe(true)
  })

  it("rejects an arbitrary string", () => {
    expect(taskRecordSchema.safeParse(record("not-a-date")).success).toBe(false)
  })
})

describe("userRecordSchema", () => {
  function user(overrides: Record<string, unknown> = {}) {
    return {
      id: "usr_google",
      name: "Grace Google",
      email: "google@example.com",
      roleId: "rol_member",
      password: "secret",
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    }
  }

  it("accepts a legacy record with a password", () => {
    expect(userRecordSchema.safeParse(user()).success).toBe(true)
  })

  it("accepts a null password for a Google-only User", () => {
    expect(userRecordSchema.safeParse(user({ password: null })).success).toBe(
      true
    )
  })

  it("accepts and keeps an optional Google subject", () => {
    const parsed = userRecordSchema.safeParse(
      user({ password: null, googleSub: "google-sub-123" })
    )
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.googleSub).toBe("google-sub-123")

    // Null and omitted are also valid for a password User / legacy record.
    expect(userRecordSchema.safeParse(user({ googleSub: null })).success).toBe(
      true
    )
    expect(userRecordSchema.safeParse(user()).success).toBe(true)
  })

  it("accepts a Role id set without the legacy scalar", () => {
    const legacy = user()
    delete (legacy as { roleId?: unknown }).roleId
    const parsed = userRecordSchema.safeParse({
      ...legacy,
      roleIds: ["rol_member", "rol_manager"],
    })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.roleIds).toEqual(["rol_member", "rol_manager"])
  })

  it("accepts both storage shapes while legacy records are readable", () => {
    expect(
      userRecordSchema.safeParse(
        user({ roleIds: ["rol_member", "rol_manager"] })
      ).success
    ).toBe(true)
  })

  it("requires at least one Role storage shape", () => {
    const record = user()
    delete (record as { roleId?: unknown }).roleId
    expect(userRecordSchema.safeParse(record).success).toBe(false)
  })

  it("rejects an empty Role id set", () => {
    const record = user()
    delete (record as { roleId?: unknown }).roleId
    expect(userRecordSchema.safeParse({ ...record, roleIds: [] }).success).toBe(
      false
    )
  })
})

describe("roleRecordSchema", () => {
  function role(overrides: Record<string, unknown> = {}) {
    return {
      id: "rol_admin",
      title: "Administrator",
      description: "Full access.",
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      ...overrides,
    }
  }

  it("accepts active and inactive statuses", () => {
    expect(roleRecordSchema.safeParse(role()).success).toBe(true)
    expect(
      roleRecordSchema.safeParse(role({ status: "inactive" })).success
    ).toBe(true)
  })

  it("accepts a null description", () => {
    expect(
      roleRecordSchema.safeParse(role({ description: null })).success
    ).toBe(true)
  })

  it("rejects an unknown status", () => {
    expect(
      roleRecordSchema.safeParse(role({ status: "archived" })).success
    ).toBe(false)
  })

  it("requires the contract fields", () => {
    expect(roleRecordSchema.safeParse({ id: "rol_x" }).success).toBe(false)
  })
})

describe("dueDateWriteSchema", () => {
  it("accepts a UTC instant", () => {
    expect(
      dueDateWriteSchema.safeParse("2026-06-01T02:30:00.000Z").success
    ).toBe(true)
  })

  it("accepts an instant with a numeric offset", () => {
    expect(
      dueDateWriteSchema.safeParse("2026-06-01T09:30:00+07:00").success
    ).toBe(true)
  })

  it("accepts null and an omitted value", () => {
    expect(dueDateWriteSchema.safeParse(null).success).toBe(true)
    expect(dueDateWriteSchema.safeParse(undefined).success).toBe(true)
  })

  it("rejects date-only values", () => {
    expect(dueDateWriteSchema.safeParse("2026-06-01").success).toBe(false)
  })

  it("rejects an invalid date-time", () => {
    expect(dueDateWriteSchema.safeParse("not-a-date").success).toBe(false)
    expect(
      dueDateWriteSchema.safeParse("2026-02-31T00:00:00.000Z").success
    ).toBe(false)
  })
})
