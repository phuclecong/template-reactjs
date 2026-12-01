// @vitest-environment jsdom
import type { ReactNode } from "react"
import { act, renderHook } from "@testing-library/react"
import { Refine, type DataProvider } from "@refinedev/core"
import { describe, expect, it } from "vitest"

import { useUserEmailLookup } from "@/pages/tasks/hooks/use-user-email-lookup"

/** A Users store split across pages; every page is requested with the caller's page size. */
function usersProvider(onPage: (page: number) => void): DataProvider {
  return {
    getList: async ({
      resource,
      pagination,
    }: {
      resource: string
      pagination?: { currentPage?: number; pageSize?: number }
    }) => {
      if (resource !== "users") return { data: [], total: 0 }
      const pageSize = pagination?.pageSize ?? 10
      const total = pageSize + 5
      const currentPage = pagination?.currentPage ?? 1
      onPage(currentPage)
      const start = (currentPage - 1) * pageSize
      const data = Array.from({ length: total }, (_, index) => ({
        id: `usr_${index + 1}`,
        name: `User ${index + 1}`,
        email: `user${index + 1}@example.com`,
        roles: [{ id: "rol_member", title: "Member", status: "active" }],
        password: "secret",
        createdAt: "2026-01-01T00:00:00.000Z",
      }))
      return { data: data.slice(start, start + pageSize), total }
    },
    getOne: async () => ({ data: {} }),
    create: async () => ({ data: {} }),
    update: async () => ({ data: {} }),
    deleteOne: async () => ({ data: {} }),
    getApiUrl: () => "/api",
  } as unknown as DataProvider
}

function wrapperFor(provider: DataProvider) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <Refine
        dataProvider={provider}
        resources={[{ name: "users" }]}
        options={{
          syncWithLocation: false,
          disableTelemetry: true,
          reactQuery: {
            clientConfig: { defaultOptions: { queries: { retry: false } } },
          },
        }}
      >
        {children}
      </Refine>
    )
  }
}

describe("useUserEmailLookup", () => {
  it("fetches the Users lookup on demand, paginated to completion", async () => {
    const pages: number[] = []
    const { result } = renderHook(() => useUserEmailLookup(), {
      wrapper: wrapperFor(usersProvider((page) => pages.push(page))),
    })

    // Nothing is requested until the Export asks for the lookup.
    expect(pages).toEqual([])

    let emails: Map<string, string> | undefined
    await act(async () => {
      emails = await result.current.loadAll()
    })

    expect(pages).toEqual([1, 2])
    // 105 users at a 100-row page: the last one only exists on page two.
    expect(emails?.size).toBe(105)
    expect(result.current.resolveEmail("usr_105")).toBe("user105@example.com")
  })

  it("resolves a missing or unreferenced user to an empty string", async () => {
    const { result } = renderHook(() => useUserEmailLookup(), {
      wrapper: wrapperFor(usersProvider(() => {})),
    })

    await act(async () => {
      await result.current.loadAll()
    })

    expect(result.current.resolveEmail("usr_deleted")).toBe("")
    expect(result.current.resolveEmail(null)).toBe("")
    expect(result.current.resolveEmail(undefined)).toBe("")
  })
})
