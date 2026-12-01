import type { ReactNode } from "react"
import { BrowserRouter, Route, Routes } from "react-router-dom"

import { RetryableLazy } from "@/components/retryable-lazy"
import { ThemeProvider } from "@/components/theme-provider"
import {
  AuthPageSkeleton,
  DashboardPageSkeleton,
  PagesPageSkeleton,
  ProfilePageSkeleton,
  SettingsPageSkeleton,
  TablePageSkeleton,
} from "@/components/page-skeletons"
import { Providers } from "@/providers"
import { ProtectedRoute, RedirectIfAuthed } from "@/routes/protected-route"
import { AppShellLayout } from "@/routes/app-shell-layout"
import { AdminOnlyRoute, GovernedPageGuard, HomeRedirect } from "@/routes/page-guard"
import { routeLoaders, type RoutePath } from "@/routes/route-loaders"

// Route views are split out of the entry chunk. `routeLoaders` is also used by
// sidebar/breadcrumb intent prefetching, so both paths share one import. Each
// route owns a chunk error boundary so a failed import offers a retry instead
// of blanking the shell. The guards, shell, providers, and this component stay
// eager.
function LazyRoute({
  path,
  fallback,
}: {
  path: RoutePath
  fallback: ReactNode
}) {
  return (
    <RetryableLazy
      // A route change reuses this component position; the key makes React
      // mount a fresh lazy component instead of keeping the previous route.
      key={path}
      loader={routeLoaders[path]}
      props={{}}
      fallback={fallback}
    />
  )
}

export function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <Providers>
          <Routes>
            <Route element={<RedirectIfAuthed />}>
              <Route
                path="/login"
                element={
                  <LazyRoute path="/login" fallback={<AuthPageSkeleton />} />
                }
              />
              <Route
                path="/register"
                element={
                  <LazyRoute path="/register" fallback={<AuthPageSkeleton />} />
                }
              />
              <Route
                path="/forgot-password"
                element={
                  <LazyRoute
                    path="/forgot-password"
                    fallback={<AuthPageSkeleton />}
                  />
                }
              />
            </Route>
            {/* Public on purpose: a reset link must open whether the visitor is
                signed in or signed out. Completing the reset clears the session. */}
            <Route
              path="/reset-password"
              element={
                <LazyRoute
                  path="/reset-password"
                  fallback={<AuthPageSkeleton />}
                />
              }
            />
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShellLayout />}>
                {/* The home rule resolves `/` to Dashboard, the first accessible
                    Page, or the in-shell No-access page (ADR-0027). */}
                <Route path="/" element={<HomeRedirect />} />
                <Route element={<GovernedPageGuard />}>
                  <Route
                    path="/dashboard"
                    element={
                      <LazyRoute
                        path="/dashboard"
                        fallback={<DashboardPageSkeleton />}
                      />
                    }
                  />
                  <Route
                    path="/tasks"
                    element={
                      <LazyRoute
                        path="/tasks"
                        fallback={<TablePageSkeleton kind="tasks" />}
                      />
                    }
                  />
                  <Route
                    path="/users"
                    element={
                      <LazyRoute
                        path="/users"
                        fallback={<TablePageSkeleton kind="users" />}
                      />
                    }
                  />
                  <Route
                    path="/roles"
                    element={
                      <LazyRoute
                        path="/roles"
                        fallback={<TablePageSkeleton kind="roles" />}
                      />
                    }
                  />
                  <Route
                    path="/settings"
                    element={
                      <LazyRoute
                        path="/settings"
                        fallback={<SettingsPageSkeleton />}
                      />
                    }
                  />
                </Route>
                <Route element={<AdminOnlyRoute />}>
                  <Route
                    path="/pages"
                    element={
                      <LazyRoute
                        path="/pages"
                        fallback={<PagesPageSkeleton />}
                      />
                    }
                  />
                </Route>
                <Route
                  path="/profile"
                  element={
                    <LazyRoute
                      path="/profile"
                      fallback={<ProfilePageSkeleton />}
                    />
                  }
                />
              </Route>
            </Route>
          </Routes>
        </Providers>
      </ThemeProvider>
    </BrowserRouter>
  )
}
