import { definePage } from "../page-manifest"

/**
 * Dashboard endpoint claims. The Page reads its Task summary and holds the
 * Task Live subscription, both at view level.
 */
export default definePage({
  slug: "dashboard",
  endpoints: [
    { method: "GET", path: "/api/dashboard/summary", level: "view" },
    { method: "GET", path: "/api/events", level: "view" },
  ],
})
