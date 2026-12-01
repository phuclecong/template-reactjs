import {
  expect,
  type ConsoleMessage,
  type Locator,
  type Page,
} from "@playwright/test"

/**
 * The single scroll container inside the fitted table. It carries the
 * logical page row count in `data-row-count`, which stays correct even when a
 * virtualizer mounts only a subset of rows.
 */
export const TABLE_SCROLL = '[data-slot="table-scroll"]'

/** The page-level scroll region below the fixed shell header. */
export const CONTENT_REGION = '[data-slot="shell-content"]'

/** The shared frame every list screen renders through. */
export const PAGE_FRAME = '[data-slot="table-page-layout"]'

/** The pinned pagination footer. */
export const TABLE_FOOTER = '[data-slot="table-footer"]'

/** A virtualizer spacer that reserves unmounted-row height. */
export const SPACER_ROW = 'tbody tr[data-slot="table-spacer-row"]'

/**
 * The logical data rows for the current page. The `data-slot` filter excludes
 * the header row and any virtualizer spacer rows, so this matches data rows
 * whether or not virtualization is active.
 */
export function tableRows(page: Page): Locator {
  return page.locator('tbody tr[data-slot="table-row"]')
}

/** A logical data row found by visible text, built on {@link tableRows}. */
export function rowByText(page: Page, text: string | RegExp): Locator {
  return tableRows(page).filter({ hasText: text })
}

/**
 * Read the logical data row count for the current page. The count comes from
 * the table's row model via `data-row-count`, never from the number of mounted
 * `<tr>` elements, so it survives virtualization.
 */
export async function logicalRowCount(page: Page): Promise<number> {
  const raw = await page.locator(TABLE_SCROLL).getAttribute("data-row-count")
  if (raw === null) {
    throw new Error(
      "The table scroll element has no data-row-count; the table may be in a loading, empty, or error state."
    )
  }
  const count = Number(raw)
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`The table exposed an invalid data-row-count: ${raw}`)
  }
  return count
}

/** Poll the logical page row count until it reaches `expected`. */
export async function expectLogicalRowCount(
  page: Page,
  expected: number
): Promise<void> {
  await expect
    .poll(() => logicalRowCount(page), {
      message: `Expected the table's logical row count to be ${expected}`,
    })
    .toBe(expected)
}

/**
 * Assert the browser window itself cannot scroll. The document must not
 * overflow vertically, and a large programmatic scroll must leave `scrollY`
 * at zero rather than moving the page.
 */
export async function expectWindowLocked(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement
    return root.scrollHeight - root.clientHeight
  })
  expect(overflow).toBeLessThanOrEqual(1)

  await page.evaluate(() => window.scrollTo(0, 10_000))
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
}

/**
 * Ensure a requested logical row is mounted, then scroll it into view.
 *
 * With every row mounted (before virtualization lands) this is effectively a
 * no-op: the row is found immediately and Playwright scrolls it into view.
 * Once the body virtualizes, an unmounted row has no DOM node, so this walks
 * the table body in bounded steps until the row mounts, then calls
 * `scrollIntoViewIfNeeded`. Use the locator returned by {@link rowByText} or
 * {@link tableRows} so the search never matches the header or a spacer row.
 *
 * Throws a clear error if the row never appears, which usually means it is not
 * on the current page or does not match the active filter.
 */
export async function scrollRowIntoView(
  page: Page,
  row: Locator
): Promise<Locator> {
  const maxSteps = 120
  const stepPx = 240
  const target = row.first()
  const scroller = page.locator(TABLE_SCROLL)

  await expect(scroller).toBeVisible()

  // An unmounted row can be above the current position; start from the top so
  // the downward walk cannot skip it.
  if ((await target.count()) === 0) {
    await scroller.evaluate((element) => {
      element.scrollTop = 0
    })
  }

  for (let step = 0; step < maxSteps; step += 1) {
    if ((await target.count()) > 0) {
      // A list-state change can land while we walk: the row mounts, then a
      // reset or refetch detaches it and re-renders the window. A short
      // timeout keeps the walk moving instead of waiting out the test.
      try {
        await target.scrollIntoViewIfNeeded({ timeout: 1_500 })
        if ((await target.count()) > 0) return target
      } catch {
        // The row detached mid-scroll; keep stepping to remount it.
      }
    }

    const moved = await scroller.evaluate((element, amount) => {
      const before = element.scrollTop
      element.scrollTop = Math.min(before + amount, element.scrollHeight)
      return element.scrollTop !== before
    }, stepPx)

    // Give the virtualizer a frame to render rows near the new position.
    await page.waitForTimeout(25)

    if (!moved) break
  }

  // The list may still be settling: a debounced filter or a refetch can mount
  // the requested row after the walk reaches the end. Give it a bounded grace
  // period before trying the fallback below.
  try {
    await expect
      .poll(() => target.count(), { timeout: 3_000 })
      .toBeGreaterThan(0)
  } catch {
    // A refetch can also re-sort the row above the position the walk started
    // from — a bulk edit bumps `updatedAt`, for example. The virtualizer only
    // mounts rows near the scroll offset, so a body parked at the end never
    // reveals a row that moved to the top. Return to the top and poll there
    // once more before failing.
    await scroller.evaluate((element) => {
      element.scrollTop = 0
    })

    try {
      await expect
        .poll(() => target.count(), { timeout: 3_000 })
        .toBeGreaterThan(0)
    } catch {
      throw new Error(
        `Row was not mounted after scrolling the table body ${maxSteps} steps. ` +
          `Check that it exists on the current page and matches the active filters.`
      )
    }
  }

  await target.scrollIntoViewIfNeeded()
  return target
}

/** Render an ISO instant the way the Roles screen does: local `YYYY-MM-DD HH:mm`. */
export function formatLocalDateTime(iso: string): string {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Resolves once a full document load at `pathname` finishes.
 *
 * Auth success handlers navigate twice: Refine redirects on the client, then
 * the form hard-navigates so the session boots from sessionStorage. Only the
 * second navigation replaces the document. Start this wait before the click
 * that triggers the redirect; reloading or typing while that navigation is
 * still in flight aborts it (`net::ERR_ABORTED`) or discards the input.
 */
export function waitForDocumentLoad(page: Page, pathname: RegExp) {
  return page.waitForEvent("load", () =>
    pathname.test(new URL(page.url()).pathname)
  )
}

/** Sign in and wait until the dashboard document has loaded. */
export async function login(page: Page, email: string, password: string) {
  await loginExpecting(page, email, password, /^\/dashboard$/)
}

/**
 * Sign in and wait until the post-login home resolver lands on `pathname`. The
 * default `login` covers the seeded Administrator and member (both land on
 * `/dashboard`); use this variant when Page access resolves home elsewhere or
 * to `/` (the in-shell No-access page).
 */
export async function loginExpecting(
  page: Page,
  email: string,
  password: string,
  pathname: RegExp
) {
  await page.goto("/login")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  const loaded = waitForDocumentLoad(page, pathname)
  await page.getByRole("button", { name: "Sign in" }).click()
  await loaded
  // `waitForDocumentLoad` matched the pathname during the load event; assert the
  // settled URL with a full-URL predicate so `/` and `/tasks` both stay exact.
  await page.waitForURL((url) => pathname.test(url.pathname))
}

/** Open the Tasks list from the sidebar and wait for its table. */
export async function openTasks(page: Page) {
  await page
    .locator('[data-sidebar="menu-button"]', { hasText: "Tasks" })
    .click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("table")).toBeVisible()
}

/** Sign in, then open the Tasks list. */
export async function loginToTasks(
  page: Page,
  email: string,
  password: string
) {
  await login(page, email, password)
  await openTasks(page)
}

/**
 * Create extra Roles through the mock API so a list has enough rows to
 * paginate or virtualize. `login` must have run first: the mock worker is
 * serving requests and the administrator's access token is in sessionStorage.
 * Each Role's deterministic title lets a test filter to just these rows.
 */
export async function seedRoles(
  page: Page,
  count: number,
  status: "active" | "inactive" = "active"
): Promise<void> {
  await page.evaluate(
    async ({ total, roleStatus }) => {
      const raw = sessionStorage.getItem("auth.session")
      const token =
        raw === null
          ? null
          : ((JSON.parse(raw) as { token?: string }).token ?? null)
      const headers = {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      }

      // A fetch made immediately after a full-page navigation can escape
      // before the mock worker is controlling the document, in which case the
      // dev server answers with its SPA fallback. Probe until a real JSON
      // response proves the worker is serving the request.
      let workerReady = false
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const probe = await fetch("/api/roles", { headers })
        const contentType = probe.headers.get("content-type") ?? ""
        if (probe.status !== 404 && contentType.includes("application/json")) {
          workerReady = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!workerReady) {
        throw new Error("The mock worker did not start serving role requests.")
      }

      for (let index = 1; index <= total; index += 1) {
        const suffix = String(index).padStart(2, "0")
        const response = await fetch("/api/roles", {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: `Load Role ${suffix}`,
            description: `Load description ${suffix}`,
            status: roleStatus,
          }),
        })
        if (!response.ok) {
          throw new Error(
            `Failed to create Load Role ${suffix}: ${response.status}`
          )
        }
      }
    },
    { total: count, roleStatus: status }
  )
}

/**
 * Find the first structured event the observability sink logged to the browser
 * console. The sink writes one JSON object per console call.
 */
export async function findConsoleEvent(
  messages: ConsoleMessage[],
  event: string
): Promise<
  | {
      kind?: string
      event?: string
      data?: Record<string, unknown>
    }
  | undefined
> {
  for (const message of messages) {
    const value = await message
      .args()[0]
      ?.jsonValue()
      .catch(() => undefined)
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as { kind?: string }).kind === "event" &&
      (value as { event?: string }).event === event
    ) {
      return value as {
        kind?: string
        event?: string
        data?: Record<string, unknown>
      }
    }
  }
  return undefined
}
