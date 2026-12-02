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

import type { PageManifest } from "@workspace/api/page-definition"

export type {
  PageEndpointClaim,
  PageEndpointLevel,
  PageEndpointMethod,
  PageManifest,
} from "@workspace/api/page-definition"

/**
 * Declares a Page manifest. Returns its argument unchanged so the runtime
 * shape is exactly the literal the generator reads.
 */
export function definePage<const T extends PageManifest>(manifest: T): T {
  return manifest
}
