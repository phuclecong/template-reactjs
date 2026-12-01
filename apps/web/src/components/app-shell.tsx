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

import { AppSidebar } from "@/components/app-sidebar"
import { IntentLink } from "@/components/intent-link"
import type { ShellUser } from "@/providers/auth-provider"

/**
 * Route segment → translation key, used to label breadcrumb crumbs for the
 * known authenticated pages. Unknown segments fall back to the raw slug.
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
  const { t } = useTranslation()
  const { pathname } = useLocation()
  // Read once on mount so later toggles (which write the cookie) do not
  // overwrite the provider's internal state.
  const [defaultOpen] = React.useState(() => readSidebarCookie(true))

  // Strip only a leading "dashboard" segment: /tasks is already top-level,
  // while a hypothetical /dashboard/anything keeps sensible nested crumbs.
  const segments = (pathname ?? "").split("/").filter(Boolean)
  const routeSegments =
    segments[0] === "dashboard" ? segments.slice(1) : segments

  const crumbs = [
    {
      href: "/dashboard",
      label: t("shell.title"),
      isCurrent: pathname === "/dashboard",
    },
    ...routeSegments.map((segment, index) => {
      const labelKey = SEGMENT_LABELS[segment]
      return {
        href: `/${routeSegments.slice(0, index + 1).join("/")}`,
        label: labelKey ? t(labelKey) : segment,
        isCurrent: index === routeSegments.length - 1,
      }
    }),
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
