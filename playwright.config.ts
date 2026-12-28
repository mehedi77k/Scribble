import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  workers:2,
  timeout:60000,
  expect:{timeout:10000},
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4174",
    trace: "retain-on-failure",
  },
  projects: [
    {name:"chromium",use:{...devices["Desktop Chrome"]}},
    ...(process.env.SCRIBBLE_CROSS_BROWSER?[
      {name:"firefox",use:{...devices["Desktop Firefox"]},grepInvert:/stylus pressure|touch cancel|sandbox directory|folder sync pauses|online install/},
      {name:"webkit",use:{...devices["Desktop Safari"]},grepInvert:/stylus pressure|touch cancel|sandbox directory|folder sync pauses|online install/}
    ]:[])
  ],
  webServer: {
    command: "npm run build && npx vite preview --host 127.0.0.1 --port 4174 --strictPort",
    url: "http://127.0.0.1:4174/workspace.html",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});

