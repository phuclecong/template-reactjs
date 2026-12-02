import type { ComponentType } from "react"

import type { AnyComponent, ChunkModule } from "@/utils/lazy-with-retry"

/**
 * Build-time map from a Page slug to its lazy Page component (ADR-0028).
 *
 * The directory name is the slug, so `src/pages/tasks/index.tsx` implements the
 * Page whose definition has id `tasks`. Only directories that hold Page
 * components are included; the auth, no-access, page-admin, and profile
 * directories are application surfaces, not Pages.
 *
 * `import.meta.glob` keeps the imports lazy: merely importing this module
 * records the loaders and requests no route chunk. The same map feeds the
 * governed catch-all route and intent prefetching, so a hovered link warms the
 * exact module the route will render.
 */

/** Directories under `src/pages` that are not Page components. */
const NON_PAGE_DIRECTORIES = new Set([
  "auth",
  "no-access",
  "page-admin",
  "profile",
])

/** A Page module may default-export its component or export one named. */
type PageModule = { default?: unknown } & Record<string, unknown>

type PageModuleLoader = () => Promise<PageModule>

// The negations must stay literal so Vite can exclude the non-Page directories
// at build time instead of emitting dead lazy chunks for them.
const pageModuleLoaders: Record<string, PageModuleLoader> = Object.fromEntries(
  Object.entries(
    import.meta.glob<PageModule>([
      "./*/index.tsx",
      "!./auth/index.tsx",
      "!./no-access/index.tsx",
      "!./page-admin/index.tsx",
      "!./profile/index.tsx",
    ])
  ).flatMap(([key, load]) => {
    const slug = slugFromGlobKey(key)
    if (slug === null || NON_PAGE_DIRECTORIES.has(slug)) return []
    return [[slug, load]]
  })
)

const pageManifestLoaders = import.meta.glob("./*/page.config.ts")

function slugFromGlobKey(key: string): string | null {
  // Keys look like "./tasks/index.tsx" or "./tasks/page.config.ts".
  const match = /^\.\/([^/]+)\//.exec(key)
  return match?.[1] ?? null
}

/**
 * Page slugs with a `page.config.ts` manifest in this build. This module only
 * reports presence so the Pages table can gate publishing on the build
 * (ADR-0028); the endpoint claims themselves are generated into the API.
 */
export const PAGE_MANIFEST_SLUGS: ReadonlySet<string> = new Set(
  Object.keys(pageManifestLoaders)
    .map(slugFromGlobKey)
    .filter((slug): slug is string => slug !== null)
)

/** Whether this build ships a component for `slug`. */
export function hasPageComponent(slug: string): boolean {
  return Object.hasOwn(pageModuleLoaders, slug)
}

/** Whether this build ships a Page manifest for `slug`. */
export function hasPageManifest(slug: string): boolean {
  return PAGE_MANIFEST_SLUGS.has(slug)
}

function componentOf(module: PageModule): AnyComponent | null {
  if (typeof module.default === "function") {
    return module.default as ComponentType<unknown>
  }
  for (const value of Object.values(module)) {
    if (typeof value === "function") return value as ComponentType<unknown>
  }
  return null
}

/**
 * Loads the Page component for `slug` and adapts its named or default export
 * to the `{ default: Component }` shape `RetryableLazy` expects. Throws for an
 * unknown slug rather than loading an unrelated module; callers check
 * `hasPageComponent` first so a denied or unimplemented Page never requests a
 * chunk.
 */
export function loadPageComponent(slug: string): Promise<ChunkModule<AnyComponent>> {
  if (!Object.hasOwn(pageModuleLoaders, slug)) {
    throw new Error(`No Page component is available for slug "${slug}".`)
  }

  return pageModuleLoaders[slug]!().then((module) => {
    const component = componentOf(module)
    if (!component) {
      throw new Error(`The Page component for "${slug}" exports no component.`)
    }
    return { default: component }
  })
}

const pageComponentLoaders = new Map<
  string,
  () => Promise<ChunkModule<AnyComponent>>
>()

/**
 * Returns the stable loader for a Page component. `RetryableLazy` requires a
 * stable `loader` identity, so the route must not hand it a fresh closure on
 * every render; this cache returns the same function per slug.
 */
export function pageComponentLoader(
  slug: string
): () => Promise<ChunkModule<AnyComponent>> {
  let loader = pageComponentLoaders.get(slug)
  if (!loader) {
    loader = () => loadPageComponent(slug)
    pageComponentLoaders.set(slug, loader)
  }
  return loader
}
