import * as React from "react"
import type { RoleSummary } from "@workspace/api/schemas"
import { useLocation } from "react-router-dom"
import { IntentLink } from "@/components/intent-link"
import { useTranslation } from "react-i18next"
import { useLogout } from "@refinedev/core"
import { formatRoleTitles } from "@/utils/role-titles"
import {
  ChevronRightIcon,
  ClipboardListIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  SettingsIcon,
  ShieldIcon,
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
 * The dashboard navigation. Two collapsible sections — "Manage" (Tasks, Users)
 * and "Preferences" (Settings) — rendered as static links (ADR-0002 keeps the
 * shell hand-rolled rather than Refine resource-driven), with the active item
 * derived from the current route and the User's identity in the footer.
 */
const NAV_SECTIONS = [
  {
    key: "manage",
    labelKey: "shell.section.manage",
    items: [
      {
        key: "tasks",
        labelKey: "shell.nav.tasks",
        url: "/tasks",
        icon: ClipboardListIcon,
      },
      {
        key: "users",
        labelKey: "shell.nav.users",
        url: "/users",
        icon: UsersIcon,
      },
      {
        key: "roles",
        labelKey: "shell.nav.roles",
        url: "/roles",
        icon: ShieldIcon,
      },
    ],
  },
  {
    key: "preferences",
    labelKey: "shell.section.preferences",
    items: [
      {
        key: "settings",
        labelKey: "shell.nav.settings",
        url: "/settings",
        icon: SettingsIcon,
      },
    ],
  },
] as const

export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & { user: AppSidebarUser }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const { mutate: logout, isPending } = useLogout()
  // Every held Role is visible; the helper sorts defensively rather than
  // trusting the session projection's order.
  const roleTitles = formatRoleTitles(user.roles)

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
            <SidebarMenuButton
              render={<IntentLink to="/dashboard" onClick={handleNavigate} />}
            >
              <LayoutDashboardIcon />
              <span className="truncate">{t("shell.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {NAV_SECTIONS.map((section) => (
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
                      <SidebarMenuItem key={item.key}>
                        <SidebarMenuButton
                          isActive={
                            pathname === item.url ||
                            pathname.startsWith(`${item.url}/`)
                          }
                          tooltip={t(item.labelKey)}
                          render={
                            <IntentLink
                              to={item.url}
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
