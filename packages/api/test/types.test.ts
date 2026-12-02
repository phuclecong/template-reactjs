import { describe, expectTypeOf, it } from "vitest"
import type { components, operations } from "../src/generated/api"

describe("generated client types", () => {
  it("matches the contract for User and Task", () => {
    type User = components["schemas"]["User"]
    type Task = components["schemas"]["Task"]

    expectTypeOf<User>().toMatchTypeOf<{
      id: string
      name: string
      email: string
      roles: Array<{ id: string; title: string; status: "active" | "inactive" }>
      createdAt: string
      hasPassword: boolean
    }>()
    // The Role set is the only Role field in the User response.
    expectTypeOf<User>().not.toHaveProperty("roleId")
    expectTypeOf<User>().not.toHaveProperty("role")
    expectTypeOf<User["roles"]>().toEqualTypeOf<
      Array<{ id: string; title: string; status: "active" | "inactive" }>
    >()

    expectTypeOf<Task>().toHaveProperty("title")
    expectTypeOf<Task>().toHaveProperty("status")
    expectTypeOf<Task>().toHaveProperty("assigneeId")
    expectTypeOf<Task["dueDate"]>().toEqualTypeOf<string | null | undefined>()
  })

  it("matches the contract for bulk task updates", () => {
    type BulkRequest = components["schemas"]["TaskBulkUpdateRequest"]
    type BulkResponse = components["schemas"]["TaskBulkUpdateResponse"]

    expectTypeOf<BulkRequest>().toHaveProperty("ids")
    expectTypeOf<BulkRequest>().toHaveProperty("status")
    expectTypeOf<BulkResponse>().toHaveProperty("updated")
    expectTypeOf<BulkResponse>().toHaveProperty("failed")
  })

  it("matches the contract for self-service profile updates", () => {
    type UpdateProfileRequest = components["schemas"]["UpdateProfileRequest"]
    type UpdateCurrentUser = operations["updateCurrentUser"]

    expectTypeOf<UpdateProfileRequest>().toEqualTypeOf<{ name: string }>()
    expectTypeOf<keyof UpdateProfileRequest>().toEqualTypeOf<"name">()
    expectTypeOf<UpdateCurrentUser>().toHaveProperty("responses")
  })

  it("matches the contract for the Role summary", () => {
    type RoleSummary = components["schemas"]["RoleSummary"]

    expectTypeOf<RoleSummary>().toMatchTypeOf<{
      id: string
      title: string
      status: "active" | "inactive"
    }>()
  })

  it("matches the contract for replacing a user's Role set", () => {
    type UpdateUserRolesRequest =
      components["schemas"]["UpdateUserRolesRequest"]
    type UpdateUserRoles = operations["updateUserRoles"]

    expectTypeOf<UpdateUserRolesRequest>().toEqualTypeOf<{
      roleIds: string[]
    }>()
    expectTypeOf<keyof UpdateUserRolesRequest>().toEqualTypeOf<"roleIds">()
    expectTypeOf<UpdateUserRoles>().toHaveProperty("responses")
  })

  it("matches the contract for Role and RoleStatus", () => {
    type Role = components["schemas"]["Role"]
    type RoleStatus = components["schemas"]["RoleStatus"]

    expectTypeOf<Role>().toMatchTypeOf<{
      id: string
      title: string
      description: string | null
      status: "active" | "inactive"
      createdAt: string
      updatedAt: string
    }>()
    expectTypeOf<RoleStatus>().toEqualTypeOf<"active" | "inactive">()
  })

  it("matches the contract for role writes", () => {
    type Create = components["schemas"]["RoleCreateRequest"]
    type Update = components["schemas"]["RoleUpdateRequest"]
    type BulkUpdate = components["schemas"]["RoleBulkUpdateRequest"]
    type BulkUpdateResponse = components["schemas"]["RoleBulkUpdateResponse"]
    type BulkDelete = components["schemas"]["RoleBulkDeleteRequest"]
    type BulkDeleteResponse = components["schemas"]["RoleBulkDeleteResponse"]
    type Failure = components["schemas"]["RoleBulkFailure"]

    expectTypeOf<Create>().toMatchTypeOf<{
      title: string
      description?: string | null
      status?: "active" | "inactive"
    }>()
    expectTypeOf<Update>().toMatchTypeOf<{
      title?: string
      description?: string | null
      status?: "active" | "inactive"
    }>()
    expectTypeOf<BulkUpdate["ids"]>().toEqualTypeOf<string[]>()
    expectTypeOf<BulkUpdate>().toHaveProperty("description")
    expectTypeOf<BulkUpdateResponse["updated"]>().toEqualTypeOf<number>()
    expectTypeOf<BulkDelete["ids"]>().toEqualTypeOf<string[]>()
    expectTypeOf<BulkDeleteResponse["deleted"]>().toEqualTypeOf<number>()
    expectTypeOf<Failure["reason"]>().toEqualTypeOf<
      "not_found" | "system_role" | "referenced" | "validation" | "page_admin"
    >()
  })

  it("accepts nullable string dueDate on every write request", () => {
    type CreateRequest = components["schemas"]["TaskCreateRequest"]
    type UpdateRequest = components["schemas"]["TaskUpdateRequest"]
    type BulkRequest = components["schemas"]["TaskBulkUpdateRequest"]

    expectTypeOf<CreateRequest["dueDate"]>().toEqualTypeOf<
      string | null | undefined
    >()
    expectTypeOf<UpdateRequest["dueDate"]>().toEqualTypeOf<
      string | null | undefined
    >()
    expectTypeOf<BulkRequest["dueDate"]>().toEqualTypeOf<
      string | null | undefined
    >()
  })

  it("matches the contract for the Page definition", () => {
    type PageId = components["schemas"]["PageId"]
    type PageStatus = components["schemas"]["PageStatus"]
    type PageSection = components["schemas"]["PageSection"]
    type PageIcon = components["schemas"]["PageIcon"]
    type PageLocalizedText = components["schemas"]["PageLocalizedText"]
    type Page = components["schemas"]["Page"]
    type PageSummary = components["schemas"]["PageSummary"]
    type IconName =
      | "layout-dashboard"
      | "clipboard-list"
      | "users"
      | "shield"
      | "settings"
      | "home"
      | "folder"
      | "file-text"
      | "chart-bar"
      | "calendar"
      | "bell"
      | "mail"
      | "book-open"

    // The slug replaces the closed five-literal union.
    expectTypeOf<PageId>().toEqualTypeOf<string>()
    expectTypeOf<PageStatus>().toEqualTypeOf<"draft" | "published">()
    expectTypeOf<PageSection>().toEqualTypeOf<"manage" | "preferences">()
    expectTypeOf<PageIcon>().toEqualTypeOf<IconName>()
    expectTypeOf<PageLocalizedText>().toEqualTypeOf<{
      en: string
      vi?: string
    }>()

    type DefinitionShape = {
      id: string
      system: boolean
      status: "draft" | "published"
      title: { en: string; vi?: string }
      description: { en?: string; vi?: string } | null
      icon: IconName
      section: "manage" | "preferences" | null
      order: number
      isHome: boolean
    }

    expectTypeOf<Page>().toMatchTypeOf<DefinitionShape>()
    expectTypeOf<PageSummary>().toMatchTypeOf<DefinitionShape>()
    expectTypeOf<Page["section"]>().toEqualTypeOf<
      "manage" | "preferences" | null
    >()
    expectTypeOf<PageSummary["settings"]>().toEqualTypeOf<
      Page | null | undefined
    >()
  })

  it("matches the contract for creating a Page", () => {
    type PageCreateRequest = components["schemas"]["PageCreateRequest"]
    type CreatePage = operations["createPage"]

    expectTypeOf<PageCreateRequest>().toMatchTypeOf<{
      slug: string
      title: { en: string; vi?: string }
      description?: { en?: string; vi?: string } | null
      icon: components["schemas"]["PageIcon"]
      section: "manage" | "preferences" | null
      order: number
      accessMode: "public" | "private"
      admins: Array<{ type: "user" | "role"; id: string }>
      permissions: Array<{
        type: "user" | "role"
        id: string
        level: "view" | "edit"
      }>
    }>()
    // Status, category, and Home membership are server-owned.
    expectTypeOf<PageCreateRequest>().not.toHaveProperty("status")
    expectTypeOf<PageCreateRequest>().not.toHaveProperty("system")
    expectTypeOf<PageCreateRequest>().not.toHaveProperty("isHome")
    expectTypeOf<CreatePage>().toHaveProperty("responses")
  })

  it("matches the contract for updating a Page", () => {
    type PageUpdateRequest = components["schemas"]["PageUpdateRequest"]
    type UpdatePage = operations["updatePage"]

    expectTypeOf<PageUpdateRequest>().toMatchTypeOf<{
      title?: { en: string; vi?: string }
      description?: { en?: string; vi?: string } | null
      icon?: components["schemas"]["PageIcon"]
      section?: "manage" | "preferences" | null
      order?: number
      status?: "draft" | "published"
      isHome?: boolean
    }>()
    // Access settings, identity, and category are not part of PATCH.
    expectTypeOf<PageUpdateRequest>().not.toHaveProperty("accessMode")
    expectTypeOf<PageUpdateRequest>().not.toHaveProperty("admins")
    expectTypeOf<PageUpdateRequest>().not.toHaveProperty("permissions")
    expectTypeOf<PageUpdateRequest>().not.toHaveProperty("slug")
    expectTypeOf<PageUpdateRequest>().not.toHaveProperty("system")
    expectTypeOf<UpdatePage>().toHaveProperty("responses")
  })
})
