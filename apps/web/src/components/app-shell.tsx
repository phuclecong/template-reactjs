import * as React from "react"
import { useLocation } from "react-router-dom"
import { useTranslation } from "react-i18next"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@workspace/ui/components/breadcrumb"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@workspace/ui/components/sidebar"
import { TooltipProvider } from "@workspace/ui/components/tooltip"
import { resolveLocalizedText } from "@workspace/api/page-definition"

import { AppSidebar } from "@/components/app-sidebar"
import { IntentLink } from "@/components/intent-link"
import type { ShellUser } from "@/providers/auth-provider"
import { usePageAccess } from "@/providers/page-access"

/**
 * Chrome route segment → translation key. Page segments use the Page
 * definition's localized title instead (ADR-0028); these keys label the Pages
 * and Profile surfaces, which are not Pages, and act as a fallback while the
 * access snapshot resolves. Unknown segments fall back to the raw slug.
 */
type SegmentLabelKey =
  | "shell.nav.tasks"
  | "shell.nav.users"
  | "shell.nav.roles"
  | "shell.nav.settings"
  | "shell.nav.pages"
  | "shell.nav.profile"

const SEGMENT_LABELS: Record<string, SegmentLabelKey> = {
  tasks: "shell.nav.tasks",
  users: "shell.nav.users",
  roles: "shell.nav.roles",
  settings: "shell.nav.settings",
  pages: "shell.nav.pages",
  profile: "shell.nav.profile",
}

const SIDEBAR_COOKIE_NAME = "sidebar_state"

/**
 * The registry `SidebarProvider` persists the collapsed rail to the
 * `sidebar_state` cookie but never reads it. This SPA has no server layout to
 * hydrate the initial state, so the app shell restores it here and passes it
 * in as `defaultOpen` (ADR-0009 keeps the vendored file unedited).
 */
function readSidebarCookie(fallback: boolean): boolean {
  if (typeof document === "undefined") return fallback
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${SIDEBAR_COOKIE_NAME}=([^;]*)`)
  )
  return match ? match[1] === "true" : fallback
}

/**
 * App shell for every authenticated route: a collapsible sidebar (icon rail
 * on desktop, Sheet drawer on mobile) plus a content inset with a sticky
 * header. The shell is the app-owned seam that restores the persisted sidebar
 * state; the registry provider only writes the cookie.
 */
export function AppShell({
  user,
  children,
}: {
  user: ShellUser
  children: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const { pathname } = useLocation()
  const { pages, homePath, isLoading } = usePageAccess()
  const language = i18n.resolvedLanguage ?? i18n.language
  // Read once on mount so later toggles (which write the cookie) do not
  // overwrite the provider's internal state.
  const [defaultOpen] = React.useState(() => readSidebarCookie(true))

  // The home Page owns `/`, so its slug is not repeated as a nested crumb.
  // Everything else keeps top-level segments (`/tasks`, `/tasks/123`). While
  // the snapshot resolves the home slug is unknown, so show only the root to
  // avoid briefly rendering the home slug twice.
  const segments = (pathname ?? "").split("/").filter(Boolean)
  const homeSlug = homePath?.replace(/^\//, "")
  const routeSegments = isLoading
    ? []
    : homeSlug && segments[0] === homeSlug
      ? segments.slice(1)
      : segments

  const labelForSegment = (segment: string) => {
    const page = pages?.find((summary) => summary.id === segment)
    if (page) return resolveLocalizedText(page.title, language)
    const labelKey = SEGMENT_LABELS[segment]
    return labelKey ? t(labelKey) : segment
  }

  const homePage = homePath
    ? pages?.find((summary) => `/${summary.id}` === homePath)
    : undefined
  const rootLabel = homePage
    ? resolveLocalizedText(homePage.title, language)
    : t("shell.title")

  const crumbs = [
    {
      href: homePath ?? "/",
      label: rootLabel,
      isCurrent: routeSegments.length === 0,
    },
    ...routeSegments.map((segment, index) => ({
      href: `/${routeSegments.slice(0, index + 1).join("/")}`,
      label: labelForSegment(segment),
      isCurrent: index === routeSegments.length - 1,
    })),
  ]

  return (
    <TooltipProvider>
      <SidebarProvider
        defaultOpen={defaultOpen}
        className="h-svh overflow-hidden"
      >
        <AppSidebar user={user} collapsible="icon" />
        <SidebarInset className="min-h-0">
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-muted/90 bg-background px-4">
            <SidebarTrigger
              aria-label={t("shell.toggleSidebar")}
              className="-ml-1"
            />
            <Breadcrumb>
              <BreadcrumbList>
                {crumbs.map((crumb, index) => (
                  <React.Fragment key={`${crumb.href}-${index}`}>
                    {index > 0 && <BreadcrumbSeparator />}
                    <BreadcrumbItem>
                      {crumb.isCurrent ? (
                        <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink render={<IntentLink to={crumb.href} />}>
                          {crumb.label}
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                  </React.Fragment>
                ))}
              </BreadcrumbList>
            </Breadcrumb>
          </header>
          <div
            data-slot="shell-content"
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
          >
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
