import { defineConfig, devices } from "@playwright/test";
import process from "node:process";

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 90000,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:4178" },
  projects: [
    { name: "notebook", use: { browserName: "chromium" } },
    { name: "iphone-webkit", use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
  webServer: {
    command: "node tests/buildOfflineTest.js --serve",
    url: "http://127.0.0.1:4178",
    timeout: 120000,
    reuseExistingServer: !process.env.CI,
  },
});
