/**
 * Headless-browser verification: loads pages, optionally signs in through the
 * real UI, captures screenshots and reports console/page errors.
 * Usage: node scripts/shoot.mjs <baseURL> <outDir> <page...> [--login email password]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const loginIdx = args.indexOf('--login');
const credentials = loginIdx >= 0 ? args.slice(loginIdx + 1, loginIdx + 3) : null;
const rest = loginIdx >= 0 ? [...args.slice(0, loginIdx), ...args.slice(loginIdx + 3)] : args;
const [baseURL, outDir, ...pages] = rest;
if (!baseURL || !outDir) {
  console.error('Usage: node scripts/shoot.mjs <baseURL> <outDir> <page...> [--login email password]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const report = { baseURL, screenshots: [], consoleErrors: [], pageErrors: [], failedRequests: [], checks: [] };
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('console', (msg) => {
    // Generic resource-load notices are tracked with URLs via the response listener;
    // the anonymous /api/auth/me probe on the login page legitimately returns 401.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
      report.consoleErrors.push(msg.text().slice(0, 300));
    }
  });
  page.on('pageerror', (err) => report.pageErrors.push(String(err).slice(0, 300)));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('/api/auth/me')) {
      report.failedRequests ??= [];
      report.failedRequests.push(`${res.status()} ${res.url().replace(baseURL, '')}`);
    }
  });

  if (credentials) {
    await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
    await page.fill('#email', credentials[0]);
    await page.fill('#password', credentials[1]);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
    report.checks.push('login through UI succeeded');
  }

  for (const pagePath of pages) {
    const url = pagePath.startsWith('http') ? pagePath : `${baseURL}${pagePath}`;
    await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(400);
    const name = (pagePath === '/' ? 'dashboard' : pagePath.replace(/^\//, '').replace(/[^\w-]+/g, '_')) + '.png';
    const file = path.join(outDir, name);
    await page.screenshot({ path: file, fullPage: true });
    const bodyText = await page.textContent('body');
    report.screenshots.push({ page: pagePath, file });
    if (!bodyText || bodyText.trim().length < 20) report.checks.push(`EMPTY PAGE CONTENT at ${pagePath}`);
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(report, null, 2));
if (report.pageErrors.length > 0) process.exitCode = 1;
