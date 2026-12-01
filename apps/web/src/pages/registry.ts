import type { LucideIcon } from "lucide-react"
import {
  ClipboardListIcon,
  LayoutDashboardIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from "lucide-react"

import type { PageId } from "@workspace/api/page-access"

/**
 * The single client-side registry of the five governed Pages (ADR-0027). It
 * owns each Page's stable slug, route, navigation label and icon, sidebar
 * section, and order, plus the pathname resolver the sidebar and the future
 * route guard, home resolver, and Pages table consume — so none of them keeps
 * a second copy of this vocabulary.
 */

/** Translation keys for the five governed Page labels (mirrored in en/vi). */
export type PageLabelKey =
  | "shell.nav.dashboard"
  | "shell.nav.tasks"
  | "shell.nav.users"
  | "shell.nav.roles"
  | "shell.nav.settings"

/** Sidebar groupings. Dashboard has no section: it is the header destination. */
export type PageSection = "manage" | "preferences"

export interface PageDefinition {
  id: PageId
  path: string
  labelKey: PageLabelKey
  icon: LucideIcon
  section: PageSection | null
  order: number
}

export const PAGE_DEFINITIONS: readonly PageDefinition[] = [
  {
    id: "dashboard",
    path: "/dashboard",
    labelKey: "shell.nav.dashboard",
    icon: LayoutDashboardIcon,
    section: null,
    order: 0,
  },
  {
    id: "tasks",
    path: "/tasks",
    labelKey: "shell.nav.tasks",
    icon: ClipboardListIcon,
    section: "manage",
    order: 1,
  },
  {
    id: "users",
    path: "/users",
    labelKey: "shell.nav.users",
    icon: UsersIcon,
    section: "manage",
    order: 2,
  },
  {
    id: "roles",
    path: "/roles",
    labelKey: "shell.nav.roles",
    icon: ShieldIcon,
    section: "manage",
    order: 3,
  },
  {
    id: "settings",
    path: "/settings",
    labelKey: "shell.nav.settings",
    icon: SettingsIcon,
    section: "preferences",
    order: 4,
  },
]

export interface NavSection {
  key: "manage" | "preferences"
  labelKey: "shell.section.manage" | "shell.section.preferences"
  pageIds: readonly PageId[]
}

export const NAV_SECTIONS: readonly NavSection[] = [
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
]

const PAGE_BY_ID = new Map(PAGE_DEFINITIONS.map((page) => [page.id, page]))

/** Resolves a known Page id to its definition; unknown ids fail fast. */
export function pageById(id: PageId): PageDefinition {
  const page = PAGE_BY_ID.get(id)
  if (!page) throw new Error(`Unknown page id: ${String(id)}`)
  return page
}

/**
 * Resolves a pathname to the Page it belongs to, using the longest path prefix
 * so `/tasks` and `/tasks/123` both resolve to Tasks while `/profile`, `/pages`,
 * and the auth routes resolve to nothing. Trailing slashes are ignored.
 */
export function pageForPathname(pathname: string): PageDefinition | undefined {
  const normalized = pathname.replace(/\/+$/, "")
  let match: PageDefinition | undefined

  for (const page of PAGE_DEFINITIONS) {
    if (normalized === page.path || normalized.startsWith(`${page.path}/`)) {
      if (!match || page.path.length > match.path.length) match = page
    }
  }

  return match
}
