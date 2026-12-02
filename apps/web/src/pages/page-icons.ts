import type { LucideIcon } from "lucide-react"
import {
  BellIcon,
  BookOpenIcon,
  CalendarIcon,
  ChartBarIcon,
  CircleIcon,
  ClipboardListIcon,
  FileTextIcon,
  FolderIcon,
  HomeIcon,
  LayoutDashboardIcon,
  MailIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from "lucide-react"
import type { PageIconName } from "@workspace/api/page-definition"

/**
 * The curated Page icon map (ADR-0028). The API stores one allowlisted icon
 * name per Page; the web owns the Lucide components so the bundle stays static
 * and the API never imports an icon library.
 */
export const PAGE_ICONS: Record<PageIconName, LucideIcon> = {
  "layout-dashboard": LayoutDashboardIcon,
  "clipboard-list": ClipboardListIcon,
  users: UsersIcon,
  shield: ShieldIcon,
  settings: SettingsIcon,
  home: HomeIcon,
  folder: FolderIcon,
  "file-text": FileTextIcon,
  "chart-bar": ChartBarIcon,
  calendar: CalendarIcon,
  bell: BellIcon,
  mail: MailIcon,
  "book-open": BookOpenIcon,
}

/**
 * A neutral icon for a name outside the allowlist. The database validates the
 * field, but a stale or hand-edited row must not crash the shell.
 */
const FALLBACK_PAGE_ICON = CircleIcon

/** Resolves an icon name, falling back to a neutral icon for unknown names. */
export function pageIcon(name: string | null | undefined): LucideIcon {
  if (name !== null && name !== undefined && Object.hasOwn(PAGE_ICONS, name)) {
    return PAGE_ICONS[name as PageIconName]
  }
  return FALLBACK_PAGE_ICON
}
