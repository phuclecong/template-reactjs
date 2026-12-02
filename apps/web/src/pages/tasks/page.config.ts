import { definePage } from "../page-manifest"

/**
 * Tasks endpoint claims. Reads require Tasks view; every write requires Tasks
 * edit. The User catalogue (the assignee picker) and the Task Live channel are
 * auxiliary reads, so they are claimed at view level too.
 */
export default definePage({
  slug: "tasks",
  endpoints: [
    { method: "GET", path: "/api/tasks", level: "view" },
    { method: "GET", path: "/api/tasks/export", level: "view" },
    { method: "GET", path: "/api/tasks/{id}", level: "view" },
    { method: "POST", path: "/api/tasks", level: "edit" },
    { method: "PATCH", path: "/api/tasks/bulk", level: "edit" },
    { method: "POST", path: "/api/tasks/import", level: "edit" },
    { method: "PATCH", path: "/api/tasks/{id}", level: "edit" },
    { method: "DELETE", path: "/api/tasks/{id}", level: "edit" },
    { method: "GET", path: "/api/users", level: "view" },
    { method: "GET", path: "/api/events", level: "view" },
  ],
})
