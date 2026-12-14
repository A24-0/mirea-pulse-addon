import { defineConfig } from '@playwright/test';

const integrated = process.env.PULSE_E2E_URL;
const BACKEND_PORT = 18080;
const FRONTEND_PORT = 15173;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: integrated || `http://127.0.0.1:${FRONTEND_PORT}`,
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        viewport: { width: 1280, height: 840 },
      },
    },
    {
      name: 'mobile',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: integrated ? undefined : [
    {
      command: `PORT=${BACKEND_PORT} DB_PATH=/tmp/new_pulse_e2e.db CORS_ORIGIN=http://127.0.0.1:${FRONTEND_PORT} go run ./cmd/server`,
      cwd: './backend',
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `VITE_API_TARGET=http://127.0.0.1:${BACKEND_PORT} npx vite --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`,
      url: `http://127.0.0.1:${FRONTEND_PORT}`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
