#!/usr/bin/env node
/**
 * Generates the API-owned Page endpoint-claims artifact from the web app's
 * Page manifests (ADR-0028).
 *
 * It scans `apps/web/src/pages/<slug>/page.config.ts`, loads each manifest with
 * jiti (no bundler required), validates the claims, and renders
 * `packages/api/src/generated/page-endpoints.ts`. The API never imports web
 * code at runtime; it consumes only this checked-in artifact.
 *
 *   node scripts/generate-page-endpoints.mjs           # write the artifact
 *   node scripts/generate-page-endpoints.mjs --check   # fail if it is stale
 *
 * The pure validation and rendering rules live in
 * `src/page-endpoint-manifest.ts` so the vitest suite can exercise them.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { createJiti } from "jiti"

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const apiDirectory = resolve(scriptDirectory, "..")
const repoRoot = resolve(apiDirectory, "../..")
const pagesDirectory = join(repoRoot, "apps/web/src/pages")
const artifactPath = join(apiDirectory, "src/generated/page-endpoints.ts")
const pureModulePath = join(apiDirectory, "src/page-endpoint-manifest.ts")

const jiti = createJiti(import.meta.url, { interopDefault: false })

async function loadPureModule() {
  return jiti.import(pureModulePath)
}

/**
 * Reads every Page manifest. Returns the generator input shape:
 * `{ directory, slug, endpoints }`, plus the file path for diagnostics.
 */
async function readPageManifests() {
  if (!existsSync(pagesDirectory)) {
    throw new Error(`Pages directory not found: ${pagesDirectory}`)
  }

  const manifests = []
  const entries = readdirSync(pagesDirectory, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const manifestPath = join(pagesDirectory, entry.name, "page.config.ts")
    if (!existsSync(manifestPath)) continue

    const manifest = await jiti.import(manifestPath, { default: true })
    if (
      typeof manifest !== "object" ||
      manifest === null ||
      typeof manifest.slug !== "string"
    ) {
      throw new Error(
        `${manifestPath} must default-export definePage({ slug, endpoints }).`
      )
    }

    manifests.push({
      directory: entry.name,
      slug: manifest.slug,
      endpoints: Array.isArray(manifest.endpoints) ? manifest.endpoints : [],
      file: manifestPath,
    })
  }

  return manifests
}

/** Loads, validates, and renders the artifact in memory. */
export async function buildPageEndpointsArtifact() {
  const pure = await loadPureModule()
  const manifests = await readPageManifests()
  const errors = pure.validatePageManifests(manifests)
  if (errors.length > 0) {
    const error = new Error(
      `Invalid Page manifests:\n${errors.map((message) => `  - ${message}`).join("\n")}`
    )
    error.validationErrors = errors
    throw error
  }
  return pure.renderPageEndpointsArtifact(pure.collectEndpointClaims(manifests))
}

async function main() {
  const check = process.argv.includes("--check")
  const source = await buildPageEndpointsArtifact()

  if (check) {
    if (!existsSync(artifactPath)) {
      console.error(
        `Page endpoint artifact is missing: ${artifactPath}\nRun \`pnpm --filter @workspace/api generate:page-endpoints\`.`
      )
      process.exitCode = 1
      return
    }
    const checkedIn = readFileSync(artifactPath, "utf8")
    // isArtifactFresh normalizes line endings; reuse the shared rule.
    const pure = await loadPureModule()
    if (!pure.isArtifactFresh(source, checkedIn)) {
      console.error(
        "Page endpoint artifact is stale. Run `pnpm --filter @workspace/api generate:page-endpoints`."
      )
      process.exitCode = 1
      return
    }
    return
  }

  writeFileSync(artifactPath, source)
  console.log(
    `Wrote ${artifactPath.replace(`${repoRoot}/`, "")} from ${readdirSync(pagesDirectory).length} Page directories.`
  )
}

const isEntryPoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isEntryPoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
