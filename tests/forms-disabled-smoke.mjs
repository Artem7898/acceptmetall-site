// Build with PUBLIC_ORDER_FORMS_ENABLED=false (or unset), then run manually:
// node tests/forms-disabled-smoke.mjs
// Loopback-only static checks; never opens email/telephone applications or sends forms.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const assets = resolve('dist');
const expectedEmail = 'Fedor.fiberflex@gmail.com';
const expectedPhones = ['+79045511763', '+37258190619'];
const notices = {
  ru: 'Онлайн-формы временно недоступны. Отправьте запрос по электронной почте или позвоните.',
  en: 'Online forms are temporarily unavailable. Email your request or call us.',
};
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const serverApiRequests = [];
const server = http.createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (/^\/api(?:\/|$)/.test(pathname)) serverApiRequests.push(`${req.method} ${pathname}`);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const path = resolve(assets, `.${pathname}`);
    if (!path.startsWith(`${assets}${sep}`)) throw new Error('Invalid path');
    const bytes = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' });
    res.end(bytes);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
let browser;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const external = [], api = [], writes = [], errors = [], violations = [], failedAssets = [], fileChoosers = [];
  const screenshotDirectory = process.env.SCREENSHOT_DIR ? resolve(process.env.SCREENSHOT_DIR) : null;
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  let cases = 0;

  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({ javaScriptEnabled, reducedMotion: 'reduce' });
    context.setDefaultTimeout(10000);
    context.setDefaultNavigationTimeout(15000);
    context.on('request', request => {
      const url = new URL(request.url());
      if (/^\/api(?:\/|$)/.test(url.pathname)) api.push(request.url());
      if (!['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (/^\/api(?:\/|$)/.test(url.pathname)) return route.abort();
      if (url.origin === origin) return route.continue();
      external.push(url.href);
      return route.abort();
    });
    await context.addInitScript(() => {
      window.disabledFormsCspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.disabledFormsCspViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
      });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('filechooser', () => fileChoosers.push(page.url()));
    page.on('response', response => {
      if (response.status() >= 400) failedAssets.push(`${response.status()} ${response.url()}`);
    });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      for (const [path, lang] of [['/', 'ru'], ['/en/', 'en']]) {
        const label = `${lang.toUpperCase()} ${width}px JavaScript=${javaScriptEnabled}`;
        const response = await page.goto(`${origin}${path}`, { waitUntil: 'networkidle' });
        assert.equal(response.status(), 200, `${label}: homepage response`);
        assert.equal(await page.locator('html').getAttribute('lang'), lang, `${label}: language`);
        assert((await page.title()).trim(), `${label}: empty page title`);
        assert.equal(await page.locator('form, input, textarea, select, button[type="submit"], [data-order-submit], [data-order-form], [data-order-result]').count(), 0,
          `${label}: inactive forms must be absent, including hidden fields or confirmation nodes`);
        const fallback = page.locator('[data-order-unavailable]');
        assert.equal(await fallback.count(), 2, `${label}: expected quote and contact fallback notices`);
        for (let index = 0; index < 2; index++) {
          const notice = fallback.nth(index);
          assert(await notice.isVisible(), `${label}: fallback ${index + 1} must be visible`);
          assert((await notice.innerText()).replace(/\s+/g, ' ').includes(notices[lang]), `${label}: missing truthful unavailable explanation`);
          const mail = notice.locator('a[href^="mailto:"]');
          assert.equal(await mail.count(), 1, `${label}: fallback must include one email contact`);
          assert.equal(await mail.getAttribute('href'), `mailto:${expectedEmail}`, `${label}: email must be the confirmed mailbox`);
          const phones = await notice.locator('a[href^="tel:"]').evaluateAll(links => links.map(link => link.getAttribute('href').slice(4)).sort());
          assert.deepEqual(phones, [...expectedPhones].sort(), `${label}: both RU and EE telephone contacts are required`);
        }
        const confirmation = /Заявка (?:отправлена|сохранена)|Мы получили вашу заявку|Your request has been saved|Request Submitted/i;
        assert(!confirmation.test(await page.locator('body').innerText()), `${label}: misleading acceptance confirmation`);
        const heroImage = page.locator('#hero img[src$=".webp"]');
        assert.equal(await heroImage.count(), 1, `${label}: hero WebP image missing`);
        await heroImage.evaluate(async image => { await image.decode(); });
        assert(await heroImage.evaluate(image => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 && image.getBoundingClientRect().width > 0), `${label}: hero image failed to load`);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}: horizontal overflow`);
        for (const target of ['quote', 'contact']) {
          assert.equal(await page.locator(`#${target}`).count(), 1, `${label}: missing CTA target #${target}`);
          const cta = page.locator(`#hero a[href="#${target}"]`);
          assert.equal(await cta.count(), 1, `${label}: missing hero CTA #${target}`);
          await cta.click();
          await page.waitForURL(url => url.pathname === path && url.hash === `#${target}`);
          assert(await page.locator(`#${target}`).isVisible(), `${label}: CTA target #${target} unavailable`);
        }
        violations.push(...await page.evaluate(() => window.disabledFormsCspViolations || []));
        if (screenshotDirectory && javaScriptEnabled) {
          const name = `${lang}-${width === 390 ? 'mobile' : 'desktop'}`;
          await page.locator('#quote').screenshot({ path: resolve(screenshotDirectory, `${name}-quote-unavailable.png`) });
          await page.locator('#hero').screenshot({ path: resolve(screenshotDirectory, `${name}-hero.png`) });
        }
        cases++;
        console.log(`PASS ${label}: no forms or fake success; two notices, direct contacts, CTA targets and hero image`);
      }
    }
    await context.close();
  }
  assert.deepEqual(api, [], 'Disabled pages must make zero order API requests');
  assert.deepEqual(serverApiRequests, [], 'Static server unexpectedly received API traffic');
  assert.deepEqual(writes, [], 'Disabled pages must make no POST or other write requests');
  assert.deepEqual(external, [], 'Unexpected external requests');
  assert.deepEqual(errors, [], 'Browser JavaScript exceptions');
  assert.deepEqual(violations, [], 'Content Security Policy violations');
  assert.deepEqual(failedAssets, [], 'Failed page or asset responses');
  assert.deepEqual(fileChoosers, [], 'Disabled pages must not open a file chooser');
  console.log(`PASS ${cases} disabled-form browser cases; zero API/write/external requests, file choosers, CSP violations or JS exceptions`);
  if (screenshotDirectory) console.log(`PASS quote fallback and hero screenshots saved to ${screenshotDirectory}`);
} finally {
  if (browser) await browser.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
}
