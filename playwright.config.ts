import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  retries: process.env.CI ? 1 : 0,
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1',
    port: 3000,
    timeout: 60000,
    reuseExistingServer: !process.env.CI,
    timeout: 300000, // tsc + vite build of the whole app takes longer than the 60 s default
  },
  use: {
    baseURL: 'http://127.0.0.1:3000',
    video: 'retain-on-failure',
    // X-6 (#100): traces + screenshots on failure, so a red browser run
    // carries its own diagnosis — the CI jobs upload test-results/ on
    // every run (see unit-tests.yml / cross-browser.yml).
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'],
      launchOptions: { args: ['--use-gl=swiftshader'] } } },
    { name: 'webkit',   use: { ...devices['Desktop Safari'] } },
    { name: 'firefox',  use: { ...devices['Desktop Firefox'], headless: !process.env.PW_HEADED,
      // Headless Firefox on a GPU-less runner needs WebGL forced on (software rendering); without it the 3D canvas never appears.
      launchOptions: { firefoxUserPrefs: { 'webgl.disabled': false, 'webgl.force-enabled': true, 'webgl.enable-webgl2': true, 'webgl.forbid-software': false, 'webgl.out-of-process': false, 'webgl.disable-fail-if-major-performance-caveat': true, 'gfx.webrender.software': true, 'gfx.webrender.all': false, 'layers.acceleration.disabled': true, 'gfx.canvas.accelerated': false } } } },
  ],
});
