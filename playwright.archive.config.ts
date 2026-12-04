import { defineConfig } from '@playwright/test';
const port = process.env.ARCHIVE_UI_TEST_PORT ?? '3300';
const fixturePort = process.env.ARCHIVE_UI_FIXTURE_PORT ?? '4551';
export default defineConfig({
  testDir: './tests/archive-e2e',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:' + port, screenshot: 'only-on-failure' },
  webServer: [
    {
      command: 'node scripts/archive-ui-fixture.mjs',
      url: 'http://127.0.0.1:' + fixturePort + '/health',
      env: { ARCHIVE_UI_FIXTURE_PORT: fixturePort },
      reuseExistingServer: false,
    },
    {
      command: 'npm run start -w @stockflow/web -- --port ' + port,
      url: 'http://127.0.0.1:' + port,
      env: {
        ENABLE_PRIVATE_ARCHIVE_UI: '1',
        PRIVATE_ARCHIVE_API_URL:
          'http://127.0.0.1:' + fixturePort + '/api/archive',
      },
      reuseExistingServer: false,
    },
  ],
});
