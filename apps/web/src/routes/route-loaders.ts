import type { ComponentType } from "react"

import {
  hasPageComponent,
  loadPageComponent,
} from "@/pages/page-components"

type RouteModule = { default: ComponentType }

/**
 * Static route chunks. Page routes are data-driven (ADR-0028): `/{slug}` is
 * served by the governed catch-all, so its component comes from the Page
 * component map rather than a static entry here. Only the routes that never
 * resolve to a Page live in this map.
 *
 * Nothing here is invoked at module load, so no route chunk is requested at
 * startup or while idle.
 */
export const routeLoaders = {
  "/login": () =>
    import("@/routes/login").then((module) => ({
      default: module.LoginPage,
    })),
  "/register": () =>
    import("@/routes/register").then((module) => ({
      default: module.RegisterPage,
    })),
  "/forgot-password": () =>
    import("@/routes/forgot-password").then((module) => ({
      default: module.ForgotPasswordPage,
    })),
  "/reset-password": () =>
    import("@/routes/reset-password").then((module) => ({
      default: module.ResetPasswordPage,
    })),
  "/pages": () =>
    import("@/routes/pages").then((module) => ({
      default: module.PagesPage,
    })),
  "/profile": () =>
    import("@/routes/profile").then((module) => ({
      default: module.ProfilePage,
    })),
} satisfies Record<string, () => Promise<RouteModule>>

export type RoutePath = keyof typeof routeLoaders

export function isRoutePath(path: string): path is RoutePath {
  return Object.hasOwn(routeLoaders, path)
}

/** The Page slug a path belongs to: `/tasks/123?x=1` -> `tasks`. */
function slugFromPath(path: string): string | null {
  const pathname = path.split(/[?#]/, 1)[0] ?? ""
  return pathname.split("/").filter(Boolean)[0] ?? null
}

/**
 * Warms a route chunk on user intent. Static routes load their own chunk; a
 * dynamic `/{slug}` path warms the exact Page component the catch-all will
 * render, so code splitting and the "no chunk at startup" contract hold.
 * Unknown paths are ignored, and a failed optimistic import is swallowed: the
 * route render itself owns the real failure surface.
 */
export function prefetchRoute(path: string): Promise<unknown> {
  if (isRoutePath(path)) {
    return routeLoaders[path]().catch(() => undefined)
  }

  const slug = slugFromPath(path)
  if (slug === null || !hasPageComponent(slug)) return Promise.resolve()

  return loadPageComponent(slug).catch(() => undefined)
}
