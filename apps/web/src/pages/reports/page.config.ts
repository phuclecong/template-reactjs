import { definePage } from "../page-manifest"

/**
 * Reports manifest fixture (ADR-0028). The Page reads its summary at view and
 * refreshes it at edit; the API resolver enforces both levels through the
 * shared endpoint claims.
 */
export default definePage({
  slug: "reports",
  endpoints: [
    { method: "GET", path: "/api/reports/summary", level: "view" },
    { method: "POST", path: "/api/reports/refresh", level: "edit" },
  ],
})
