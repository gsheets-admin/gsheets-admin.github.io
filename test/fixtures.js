// Playwright fixtures that run the real app in a browser with Google faked out at the network level:
//
// - The app's own files are served from disk at https://app.test/ (no web server needed), with
//   test/fakes/config.js standing in for the generated config.js.
// - Google's client libraries are replaced by test/fakes/{gsi-client,gapi}.js.
// - The Sheets API (and Drive's file list) is replaced by an in-memory FakeSheetsApi (the
//   `sheetsApi` fixture).
//
// Alpine.js and Pico CSS still load from their CDN.
import { test as base, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeSheetsApi } from './fakes/sheets-api.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fake = (file) => fileURLToPath(new URL(`./fakes/${file}`, import.meta.url));

export const test = base.extend({
  sheetsApi: async ({}, use) => {
    await use(new FakeSheetsApi());
  },

  page: async ({ page, sheetsApi }, use) => {
    await page.route('https://app.test/**', (route) => {
      const { pathname } = new URL(route.request().url());
      const path = pathname === '/config.js' ? fake('config.js') : repoRoot + (pathname === '/' ? 'index.html' : pathname.slice(1));
      return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
    });
    await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ path: fake('gsi-client.js') }));
    await page.route('https://apis.google.com/js/api.js', (route) => route.fulfill({ path: fake('gapi.js') }));
    await page.route('https://sheets.googleapis.com/**', (route) => sheetsApi.handle(route));
    await page.route(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files([/?]|$)/, (route) => sheetsApi.handle(route));
    await page.exposeFunction('fakeTokenRequested', () => sheetsApi.issueToken());
    await page.exposeFunction('fakePicker', (fileIds) => sheetsApi.pick(fileIds));
    await use(page);
  },
});

export { expect };
