// Build first; run manually: node tests/layout-smoke.mjs.
// Exercises only built static pages on loopback. No API or external requests.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const assets = resolve('dist');
const routes = ['/', '/en/', '/privacy/', '/terms/', '/en/privacy/', '/en/terms/'];
const widths = [360, 390, 768, 1024, 1440, 1568];
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.avif': 'image/avif', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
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
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const external = [], errors = [], violations = [], failedAssets = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await context.addInitScript(() => {
    window.layoutCspViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.layoutCspViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) failedAssets.push(`${response.status()} ${response.url()}`);
  });
  const destinationIds = new Map();
  let combinations = 0, checkedAnchors = 0, checkedImages = 0;

  async function open(path) {
    const response = await page.goto(`${origin}${path}`, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200, `${path}: HTTP response`);
    const lang = path.startsWith('/en/') ? 'en' : 'ru';
    assert.equal(await page.locator('html').getAttribute('lang'), lang, `${path}: page language`);
    assert((await page.title()).trim(), `${path}: missing title`);
    assert.equal(await page.locator('h1').count(), 1, `${path}: expected one primary heading`);
    assert((await page.locator('h1').textContent()).trim(), `${path}: empty primary heading`);
    await page.evaluate(async () => {
      for (const image of document.images) image.loading = 'eager';
      await Promise.all(Array.from(document.images, image => image.decode().catch(() => {})));
      await document.fonts.ready;
    });
  }

  async function verifyPage(path, width) {
    const measurements = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      images: Array.from(document.images, image => ({ source: image.currentSrc || image.src, loaded: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0, width: image.getBoundingClientRect().width, height: image.getBoundingClientRect().height })),
      links: Array.from(document.querySelectorAll('a[href]'), link => link.href),
      violations: window.layoutCspViolations,
      longRunningMotion: document.getAnimations().filter(animation => {
        const timing = animation.effect?.getComputedTiming();
        return animation.playState === 'running' && (timing?.iterations === Infinity || Number(timing?.duration) > 1000);
      }).length,
    }));
    assert(measurements.documentWidth <= measurements.viewport + 1 && measurements.bodyWidth <= measurements.viewport + 1,
      `${path} at ${width}px overflows: viewport=${measurements.viewport}, document=${measurements.documentWidth}, body=${measurements.bodyWidth}`);
    for (const image of measurements.images) {
      assert(image.loaded && image.width > 0 && image.height > 0, `${path} at ${width}px: unloaded or collapsed image ${image.source}`);
      checkedImages++;
    }
    assert.equal(measurements.longRunningMotion, 0, `${path}: reduced-motion preference ignored`);
    violations.push(...measurements.violations);
    for (const href of new Set(measurements.links)) {
      const url = new URL(href);
      if (url.origin !== origin || !url.hash || url.hash === '#') continue;
      const target = decodeURIComponent(url.hash.slice(1));
      const destination = url.pathname + url.search;
      if (!destinationIds.has(destination)) {
        const response = await context.request.get(`${origin}${destination}`);
        assert.equal(response.status(), 200, `${path}: missing link destination ${href}`);
        const ids = await page.evaluate(html => Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[id]'), node => node.id), await response.text());
        destinationIds.set(destination, new Set(ids));
      }
      assert(destinationIds.get(destination).has(target), `${path}: broken local anchor ${url.pathname}${url.hash}`);
      if (destination !== path) assert.equal(url.pathname, path.startsWith('/en/') ? '/en/' : '/', `${path}: section link leaves localized home`);
      checkedAnchors++;
    }
    combinations++;
  }

  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    for (const path of routes) {
      await open(path);
      await verifyPage(path, width);
    }
    console.log(`PASS ${width}px: all six RU/EN pages, responsive bounds, anchors, images and reduced motion`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/en/']) {
    await open(path);
    const toggle = page.locator('#menuToggle');
    assert(await toggle.isVisible(), `${path}: mobile menu control missing`);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true', `${path}: menu did not open`);
    await page.locator('#mobileMenu a[href$="#about"]').click();
    await page.waitForURL(url => url.hash === '#about');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `${path}: section navigation did not close menu`);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `${path}: Escape did not close menu`);
    assert(await toggle.evaluate(node => node === document.activeElement), `${path}: Escape did not return focus to menu button`);
    violations.push(...await page.evaluate(() => window.layoutCspViolations));
  }
  console.log('PASS mobile RU/EN: menu opens, section navigation closes, Escape closes and restores focus');

  await page.setViewportSize({ width: 1440, height: 1000 });
  await open('/');
  await page.locator('header a[href="/en/"]:visible').first().click();
  await page.waitForURL(`${origin}/en/`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('footer a[href="/en/privacy/"]').click();
  await page.waitForURL(`${origin}/en/privacy/`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('header a[href="/en/#about"]:visible').first().click();
  await page.waitForURL(`${origin}/en/#about`);
  assert(await page.locator('#about').count(), 'Legal-page section link must return to localized home');
  violations.push(...await page.evaluate(() => window.layoutCspViolations));
  console.log('PASS navigation: language switch, localized privacy page and return to home section');

  if (process.env.SCREENSHOT_DIR) {
    const directory = resolve(process.env.SCREENSHOT_DIR);
    await mkdir(directory, { recursive: true });
    for (const [name, path, width, height] of [['ru-desktop', '/', 1568, 1000], ['ru-mobile', '/', 390, 844], ['en-desktop', '/en/', 1568, 1000]]) {
      await page.setViewportSize({ width, height });
      await open(path);
      await page.screenshot({ path: resolve(directory, `${name}.png`), fullPage: true });
      await page.screenshot({ path: resolve(directory, `${name}-hero.png`) });
    }
    console.log(`PASS screenshots saved to ${directory}`);
  }
  assert.deepEqual(external, [], 'Unexpected external requests');
  assert.deepEqual(errors, [], 'Browser JavaScript exceptions');
  assert.deepEqual(violations, [], 'Content Security Policy violations');
  assert.deepEqual(failedAssets, [], 'Failed page or asset responses');
  console.log(`PASS ${combinations} route/viewport combinations; ${checkedAnchors} local hash links; ${checkedImages} decoded images; no external requests, JS exceptions or CSP violations`);
} finally {
  if (browser) await browser.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
}
