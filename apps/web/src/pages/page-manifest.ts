/**
 * The Page manifest helper (ADR-0028). A manifest beside a Custom Page's
 * component declares the API endpoints whose access that Page grants:
 *
 *   export default definePage({
 *     slug: "tasks",
 *     endpoints: [{ method: "GET", path: "/api/tasks", level: "view" }],
 *   })
 *
 * This module must stay importable outside Vite: the build-time generator
 * loads it (and every `page.config.ts`) with a TypeScript loader, so it uses no
 * `@/` alias and no runtime dependency. `definePage` is an identity function
 * that exists only to type-check the declaration.
 */

export type PageEndpointMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS"

export type PageEndpointLevel = "view" | "edit"

export interface PageEndpointClaim {
  method: PageEndpointMethod
  /** An absolute API path; `{id}` or `:id` segments are wildcards. */
  path: string
  level: PageEndpointLevel
}

export interface PageManifest {
  slug: string
  endpoints: readonly PageEndpointClaim[]
}

/**
 * Declares a Page manifest. Returns its argument unchanged so the runtime
 * shape is exactly the literal the generator reads.
 */
export function definePage<const T extends PageManifest>(manifest: T): T {
  return manifest
}
