import * as React from "react"
import type { RoleSummary } from "@workspace/api/schemas"
import type { LucideIcon } from "lucide-react"
import { useLocation } from "react-router-dom"
import { IntentLink } from "@/components/intent-link"
import { useTranslation } from "react-i18next"
import { useLogout } from "@refinedev/core"
import {
  PAGE_SECTIONS,
  resolveLocalizedText,
  type PageSection,
} from "@workspace/api/page-definition"
import { pageIcon } from "@/pages/page-icons"
import { formatRoleTitles } from "@/utils/role-titles"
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

const SECTION_LABEL_KEYS: Record<
  PageSection,
  "shell.section.manage" | "shell.section.preferences"
> = {
  manage: "shell.section.manage",
  preferences: "shell.section.preferences",
}

interface NavItem {
  key: string
  path: string
  label: string
  icon: LucideIcon
  active: boolean
}

/** A Page owns `/{slug}` and every nested path beneath it. */
function isPathWithin(pathname: string, slug: string): boolean {
  return pathname === `/${slug}` || pathname.startsWith(`/${slug}/`)
}

/**
 * The app navigation, derived from the shared Page access snapshot (ADR-0028)
 * rather than a static registry: published, viewable Pages grouped by their
 * `section` and ordered by `order` then slug; empty sections hide. A Page with
 * no section is routable but absent from navigation. Titles render from the
 * Page definition with `vi -> en` fallback, and icons come from the curated
 * map. The header is the resolved home destination and links to `/`. The
 * "Pages" entry — shown to an Administrator or any caller who administers a
 * Page — is chrome, not a governed Page.
 */
export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & { user: AppSidebarUser }) {
  const { t, i18n } = useTranslation()
  const { pathname } = useLocation()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const { mutate: logout, isPending } = useLogout()
  const { pages, isAdministrator, homePath } = usePageAccess()
  const language = i18n.resolvedLanguage ?? i18n.language
  // Every held Role is visible; the helper sorts defensively rather than
  // trusting the session projection's order.
  const roleTitles = formatRoleTitles(user.roles)

  // Navigation order is the database's: `order`, ties broken by slug. Filter
  // to what the caller can actually open; while the snapshot resolves the
  // list is empty rather than wrong.
  const visiblePages = (pages ?? [])
    .filter((page) => page.status === "published" && page.access.view === true)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))

  // The home destination rule lives in the shared snapshot. Its Page supplies
  // the header title and icon; when nothing is accessible there is no link.
  const homePage = homePath
    ? (pages ?? []).find((page) => `/${page.id}` === homePath)
    : undefined
  const homeTitle = homePage
    ? resolveLocalizedText(homePage.title, language)
    : null
  const homeIcon = pageIcon(homePage?.icon)

  const pagesEntry: NavItem = {
    key: "pages",
    path: "/pages",
    label: t("shell.nav.pages"),
    icon: PanelsTopLeftIcon,
    active: pathname === "/pages" || pathname.startsWith("/pages/"),
  }

  // The Pages surface is reachable by an Administrator or any caller who
  // administers at least one Page. It is chrome, not a governed Page.
  const canAdministerPages =
    isAdministrator || (pages ?? []).some((page) => page.access.administer)

  const navSections = PAGE_SECTIONS.map((section) => ({
    key: section,
    labelKey: SECTION_LABEL_KEYS[section],
    items: [
      ...visiblePages
        .filter((page) => page.section === section)
        .map<NavItem>((page) => ({
          key: page.id,
          path: `/${page.id}`,
          label: resolveLocalizedText(page.title, language),
          icon: pageIcon(page.icon),
          active: isPathWithin(pathname, page.id),
        })),
      // Appended outside the snapshot so the Manage section stays visible even
      // when every governed Manage item is hidden.
      ...(section === "manage" && canAdministerPages ? [pagesEntry] : []),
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
            {homeTitle !== null ? (
              <SidebarMenuButton
                tooltip={homeTitle}
                render={<IntentLink to="/" onClick={handleNavigate} />}
              >
                {React.createElement(homeIcon)}
                <span className="truncate">{homeTitle}</span>
              </SidebarMenuButton>
            ) : (
              <SidebarMenuButton render={<span />}>
                {React.createElement(homeIcon)}
                <span className="truncate">{t("shell.title")}</span>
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
                      <SidebarMenuItem key={item.key}>
                        <SidebarMenuButton
                          isActive={item.active}
                          tooltip={item.label}
                          render={
                            <IntentLink
                              to={item.path}
                              onClick={handleNavigate}
                            />
                          }
                        >
                          <item.icon />
                          <span>{item.label}</span>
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
