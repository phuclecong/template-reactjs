import { definePage } from "../page-manifest"

/**
 * Reports manifest fixture. It claims no endpoints yet; #158 adds the claims
 * and handler. Its presence is what makes the `reports` Page publishable.
 */
export default definePage({
  slug: "reports",
  endpoints: [],
})
