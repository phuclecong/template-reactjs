import * as React from "react"
import type { RoleSummary } from "@workspace/api/schemas"
import type { LucideIcon } from "lucide-react"
import { useLocation } from "react-router-dom"
import { IntentLink } from "@/components/intent-link"
import { useTranslation } from "react-i18next"
import { useLogout } from "@refinedev/core"
import { formatRoleTitles } from "@/utils/role-titles"
import {
  NAV_SECTIONS,
  pageById,
  pageForPathname,
  type PageLabelKey,
} from "@/pages/registry"
import { usePageAccess } from "@/providers/page-access"
import {
  ChevronRightIcon,
  LogOutIcon,
  PanelsTopLeftIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@workspace/ui/components/sidebar"

interface AppSidebarUser {
  name: string
  email: string
  roles: RoleSummary[]
}

/**
 * The dashboard navigation, derived from the shared Page registry (ADR-0027):
 * two collapsible sections — "Manage" (Tasks, Users, Roles) and "Preferences"
 * (Settings) — with Dashboard kept out of the sections as the header title
 * destination. The active item is resolved from the current pathname through
 * the registry's pathname resolver.
 */
const DASHBOARD = pageById("dashboard")

export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & { user: AppSidebarUser }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const { mutate: logout, isPending } = useLogout()
  const { getAccess, isAdministrator, homePath } = usePageAccess()
  // Every held Role is visible; the helper sorts defensively rather than
  // trusting the session projection's order.
  const roleTitles = formatRoleTitles(user.roles)
  // The Page owning the current pathname, used to keep the nav highlight
  // identical to the pre-registry behaviour for top-level and nested paths.
  const activePageId = pageForPathname(pathname)?.id

  // Keep only Pages the caller can view, and drop any section left empty
  // (ADR-0027). While access resolves the lists are empty rather than wrong.
  // The Administrator-only "Pages" entry lives in Manage but is not a governed
  // Page, so it is appended outside the registry and must remain visible even
  // if every governed Manage item were hidden.
  const navSections: Array<{
    key: "manage" | "preferences"
    labelKey: "shell.section.manage" | "shell.section.preferences"
    items: Array<{
      id: string
      path: string
      labelKey: PageLabelKey | "shell.nav.pages"
      icon: LucideIcon
      active: boolean
    }>
  }> = NAV_SECTIONS.map((section) => ({
    key: section.key,
    labelKey: section.labelKey,
    items: [
      ...section.pageIds
        .map((id) => pageById(id))
        .filter((item) => getAccess(item.id)?.view === true)
        .map((item) => ({
          id: item.id,
          path: item.path,
          labelKey: item.labelKey,
          icon: item.icon,
          active: activePageId === item.id,
        })),
      ...(section.key === "manage" && isAdministrator
        ? [
            {
              id: "pages",
              path: "/pages",
              labelKey: "shell.nav.pages" as const,
              icon: PanelsTopLeftIcon,
              active: pathname === "/pages" || pathname.startsWith("/pages/"),
            },
          ]
        : []),
    ],
  })).filter((section) => section.items.length > 0)

  // The mobile sidebar renders as an overlay sheet, so following a link should
  // dismiss it rather than leave it covering the destination page.
  const handleNavigate = () => {
    if (isMobile) setOpenMobile(false)
  }

  const handleLogout = () => {
    logout(undefined, {
      onSuccess: (result) => {
        window.location.assign(result.redirectTo ?? "/login")
      },
    })
  }

  return (
    <Sidebar {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            {getAccess("dashboard")?.view === true ? (
              <SidebarMenuButton
                render={
                  <IntentLink
                    to={homePath ?? DASHBOARD.path}
                    onClick={handleNavigate}
                  />
                }
              >
                <DASHBOARD.icon />
                <span className="truncate">{t(DASHBOARD.labelKey)}</span>
              </SidebarMenuButton>
            ) : (
              <SidebarMenuButton render={<span />}>
                <DASHBOARD.icon />
                <span className="truncate">{t(DASHBOARD.labelKey)}</span>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {navSections.map((section) => (
          <Collapsible
            key={section.key}
            defaultOpen
            className="group/collapsible"
          >
            <SidebarGroup>
              <SidebarGroupLabel
                render={
                  state === "collapsed" ? undefined : <CollapsibleTrigger />
                }
                className="group/label text-sm text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                {t(section.labelKey)}{" "}
                <ChevronRightIcon className="ml-auto transition-transform group-data-open/collapsible:rotate-90" />
              </SidebarGroupLabel>
              <CollapsibleContent>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {section.items.map((item) => (
                      <SidebarMenuItem key={item.id}>
                        <SidebarMenuButton
                          isActive={item.active}
                          tooltip={t(item.labelKey)}
                          render={
                            <IntentLink
                              to={item.path}
                              onClick={handleNavigate}
                            />
                          }
                        >
                          <item.icon />
                          <span>{t(item.labelKey)}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </CollapsibleContent>
            </SidebarGroup>
          </Collapsible>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
                <UsersIcon />
                <div className="ml-2 grid flex-1 text-left leading-tight">
                  <span className="truncate text-sm">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {roleTitles}
                  </span>
                </div>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="truncate">
                    {user.email}
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  render={<IntentLink to="/profile" onClick={handleNavigate} />}
                >
                  <UserIcon />
                  {t("profile.editProfile")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isPending} onClick={handleLogout}>
                  <LogOutIcon />
                  {t("shell.signOut")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
