import { defineConfig } from "@playwright/test";

// The tests drive the real server with real models over a private copy of the
// sample library. Set MINDSEARCH_PYTHON and MINDSEARCH_MODELS_DIR if they are
// not the defaults (see README, Testing).
const python = process.env.MINDSEARCH_PYTHON ?? "python";
const PORT = Number(process.env.MINDSEARCH_E2E_PORT ?? 8099);

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1360, height: 860 }, colorScheme: "dark", locale: "en-GB", timezoneId: "Asia/Kolkata", channel: process.env.MINDSEARCH_BROWSER || undefined, screenshot: "only-on-failure", launchOptions: { args: process.env.MINDSEARCH_TEST_GPU ? ["--ignore-gpu-blocklist","--enable-unsafe-swiftshader"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } },
  webServer: { command: `${python} e2e/serve.py ${PORT}`, url: `http://127.0.0.1:${PORT}/api/health`, timeout: 140_000, reuseExistingServer: false },
});
