import { defineConfig } from "@playwright/test";

function loopbackPort(value: string | undefined, fallback: number): number {
  if (value !== undefined && !/^[0-9]+$/.test(value)) {
    throw new Error("Smoke ports must be decimal integers");
  }
  const port = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Smoke ports must be between 1024 and 65535");
  }
  return port;
}

const frontendPort = loopbackPort(process.env.DRW_E2E_FRONTEND_PORT, 15274);
const backendPort = loopbackPort(process.env.DRW_E2E_BACKEND_PORT, 18000);
if (frontendPort === backendPort) throw new Error("Smoke ports must differ");
const frontendOrigin = `http://127.0.0.1:${frontendPort}`;
const backendOrigin = `http://127.0.0.1:${backendPort}`;
const serverEnv = {
  VITE_PORT: String(frontendPort),
  VITE_API_BASE: backendOrigin,
  FRONTEND_URL: frontendOrigin,
  ANTHROPIC_API_KEY: "",
};
// Playwright merges webServer.env into the parent environment. Clear it again
// at the process boundary so provider credentials and proxy settings cannot leak.
const cleanEnv = 'env -i PATH="$PATH" VITE_PORT="$VITE_PORT" VITE_API_BASE="$VITE_API_BASE" FRONTEND_URL="$FRONTEND_URL" ANTHROPIC_API_KEY="" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1';

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["**/e2e/harness.spec.ts"],
  metadata: { backendOrigin },
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: frontendOrigin,
    serviceWorkers: "block",
    headless: true,
    screenshot: "only-on-failure",
  },
  outputDir: "./test-results",
  webServer: [
    {
      command: `cd backend && ${cleanEnv} python3 -B -m uvicorn app.main:app --host 127.0.0.1 --port ${backendPort}`,
      env: serverEnv,
      url: `${backendOrigin}/health`,
      timeout: 15_000,
      reuseExistingServer: false,
    },
    {
      // Preview the build to avoid development HMR WebSockets in this GET smoke.
      command: `cd frontend && ${cleanEnv} bun run build && ${cleanEnv} bun run preview --host 127.0.0.1 --port ${frontendPort} --strictPort`,
      env: serverEnv,
      url: frontendOrigin,
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
  ],
});
