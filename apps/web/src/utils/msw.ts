import { setupWorker } from "msw/browser"
import { dataHandlers } from "@workspace/api/data-handlers"
import { createLiveHandlers } from "@workspace/api/live-handlers"
import {
  ensureSeedPages,
  ensureSeedRoles,
  ensureSeedUsers,
  seedDb,
  tasks,
  users,
} from "@workspace/api/collections"

/**
 * Boots the in-browser MSW worker that serves the mock API for client-side
 * data fetching (ADR-0001, ADR-0005).
 *
 * This module is reachable only through the dynamic import in
 * `@/utils/mock-worker`: it pulls `msw/browser`, the handlers, and the
 * collections, so it must never be statically imported from the entry path.
 * The caller owns the single shared promise; this function just performs the
 * first start.
 *
 * Seeds the mock store on first visit. The collections hydrate from
 * localStorage via the `persist()` extension on construction, so we only seed
 * when the store is still empty — never clobbering persisted records (e.g. a
 * user registered before a reload).
 */
async function seedOnce(): Promise<void> {
  if (users.all().length === 0 && tasks.all().length === 0) {
    await seedDb()
  }
  // Roles and the seeded Users are newer seed entries: a store persisted before
  // they existed still has Users and Tasks, so ensure each on its own rather
  // than skipping. Both are idempotent per record and touch only what is
  // missing, so a newer seed reaches an already-persisted store.
  await ensureSeedUsers()
  await ensureSeedRoles()
  await ensureSeedPages()
}

export async function startMockWorker(): Promise<void> {
  if (typeof window === "undefined") return
  await seedOnce()
  const worker = setupWorker(
    ...dataHandlers,
    // `sse()` requires a global EventSource, so the Live handler is created
    // here in the browser rather than in the Node-safe data-handler set.
    ...createLiveHandlers({
      simulateActivity: import.meta.env.VITE_MOCK_LIVE_ACTIVITY !== "false",
    })
  )
  await worker.start({ onUnhandledFrame: "bypass" })
}
