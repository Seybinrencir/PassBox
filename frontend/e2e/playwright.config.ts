import { defineConfig, devices } from "@playwright/test";

// scripts/smoke_test.py sets this to test a real installation. Without it, the tests use the
// development servers and start them if they are not running.
const installation = process.env.PASSBOX_URL;
const developmentServers = [
  {
    command: "uv run python manage.py migrate && uv run python manage.py runserver 8010 --noreload",
    cwd: "../../backend",
    url: "http://127.0.0.1:8010/api/v1/health/",
    reuseExistingServer: true,
  },
  { command: "npm run dev", cwd: "..", url: "http://localhost:5173", reuseExistingServer: true },
];

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  // One after another: the server counts failed logins and requests per address.
  workers: 1,
  // Only for a test that never ends. A step that hangs has its own limits below, and a test with
  // several accounts derives so many keys that it takes minutes on a busy computer.
  timeout: 240_000,
  // Deriving the keys takes a few seconds on a slow computer.
  expect: { timeout: 20_000 },
  reporter: "list",
  use: {
    // As long as for an expectation. Otherwise a missing button takes the time of the whole test.
    actionTimeout: 20_000,
    navigationTimeout: 20_000,
    baseURL: installation ?? "http://localhost:5173",
    locale: "en-US",
    // The browser does not know PassBox's own certificate.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        // Firefox remembers the addresses that the tests type. In the moment after a field was filled
        // in, it looks for suggestions, and a click on the button below it can get lost then.
        launchOptions: { firefoxUserPrefs: { "browser.formfill.enable": false } },
      },
    },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
  ...(!installation && { webServer: developmentServers }),
});
