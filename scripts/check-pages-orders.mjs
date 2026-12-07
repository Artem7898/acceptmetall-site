import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { getOrderSettings } from '../src/config/orders.mjs';

export function validateOrderPage(html, settings) {
  const forms = html.match(/<form\b[^>]*>/gi) || [];
  const notices = html.match(/<(?:div|section|aside)\b[^>]*\bdata-order-unavailable\b[^>]*>/gi) || [];
  if (!settings.enabled) {
    assert.equal(forms.length, 0, 'Disabled order mode must not contain any form.');
    assert(!/<(?:input|textarea|select)\b/i.test(html), 'Disabled order mode must not collect input.');
    assert.equal(notices.length, 2, 'Both form locations must show contact alternatives.');
    for (const href of ['mailto:Fedor.fiberflex@gmail.com', 'tel:+79045511763', 'tel:+37258190619']) {
      assert(html.includes(`href="${href}"`), `Missing contact link: ${href}`);
    }
    return;
  }
  assert.equal(forms.length, 2, 'Enabled mode must render both order forms.');
  assert.equal(notices.length, 0, 'Enabled mode must not show unavailable notices.');
  for (const form of forms) {
    assert(/\bdata-order-form(?:\s|>|=)/i.test(form), 'Unexpected form.');
    assert(/\bmethod="post"/i.test(form), 'Orders must use POST.');
    assert(/\benctype="multipart\/form-data"/i.test(form), 'Orders must use multipart encoding.');
    assert(form.includes(`action="${settings.endpoint}"`), 'Rendered order endpoint differs from validated configuration.');
  }
}

async function main() {
  const settings = getOrderSettings({
    enabled: process.env.PUBLIC_ORDER_FORMS_ENABLED,
    endpoint: process.env.PUBLIC_ORDER_API_URL,
  }, { requireAbsolute: true });
  if (!process.argv.includes('--config-only')) {
    for (const page of ['dist/index.html', 'dist/en/index.html']) {
      validateOrderPage(await readFile(page, 'utf8'), settings);
    }
  }
  console.log(settings.enabled
    ? 'PASS Pages order mode: enabled, validated HTTPS API.'
    : 'PASS Pages order mode: contact only, online forms disabled.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
