import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm --filter web dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Tests drive Live updates through their own mutation, so the mock
    // activity simulator must not race them. An empty client ID keeps the
    // suite on the demo Google path even when a developer has a real client ID
    // in a local `.env`.
    env: {
      VITE_MOCK_LIVE_ACTIVITY: "false",
      VITE_GOOGLE_CLIENT_ID: "",
    },
  },
})
