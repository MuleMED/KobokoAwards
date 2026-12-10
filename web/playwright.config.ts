import { defineConfig, devices } from "@playwright/test";

// The e2e server runs without mock mode and points at its own origin. Each test fakes the
// backend responses in the browser with page.route(), so no backend is needed.
const PORT = 3101;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", ...devices["Desktop Chrome"], ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } } : {}) },
  webServer: {
    command: `next dev --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      NEXT_PUBLIC_USE_MOCK_API: "false",
      NEXT_PUBLIC_API_BASE_URL: `http://localhost:${PORT}/api/v1`,
      // Never reach a real backend from tests: anything not faked with page.route() fails fast.
      API_ORIGIN: "http://127.0.0.1:9",
    },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
