import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrderSettings } from '../src/config/orders.mjs';
import { validateOrderPage } from '../scripts/check-pages-orders.mjs';

test('forms default to contact-only, including when a stale API URL remains configured', () => {
  for (const enabled of [undefined, null, '', 'false']) {
    assert.deepEqual(getOrderSettings({ enabled, endpoint: 'not-a-url' }, { requireAbsolute: true }),
      { enabled: false, endpoint: null, origin: '' });
  }
});

test('unexpected enable flags cannot turn on data collection', () => {
  for (const enabled of ['TRUE', '1', 'yes', ' false ', true, false]) {
    assert.throws(() => getOrderSettings({ enabled }), /PUBLIC_ORDER_FORMS_ENABLED/);
  }
});

test('Pages cannot enable forms without a real HTTPS endpoint configuration', () => {
  assert.throws(() => getOrderSettings({ enabled: 'true' }, { requireAbsolute: true }), /PUBLIC_ORDER_API_URL/);
  for (const endpoint of ['/api/orders', 'http://orders.example.invalid/api/orders',
    'https://user:password@orders.example.invalid/api/orders',
    'https://orders.example.invalid/api/orders?secret=value',
    'https://orders.example.invalid/api/orders#fragment', 'https://orders.example.invalid/other']) {
    assert.throws(() => getOrderSettings({ enabled: 'true', endpoint }, { requireAbsolute: true }));
  }
  assert.deepEqual(getOrderSettings({ enabled: 'true', endpoint: 'https://orders.example.invalid/api/orders' }, { requireAbsolute: true }),
    { enabled: true, endpoint: 'https://orders.example.invalid/api/orders', origin: 'https://orders.example.invalid' });
});

test('explicit local/self-hosted mode retains the relative API route', () => {
  assert.deepEqual(getOrderSettings({ enabled: 'true' }), { enabled: true, endpoint: '/api/orders', origin: '' });
});

const contactHtml = '<div data-order-unavailable></div><div data-order-unavailable></div>' +
  '<a href="mailto:Fedor.fiberflex@gmail.com">Email</a><a href="tel:+79045511763">Phone</a><a href="tel:+37258190619">Phone</a>';

test('disabled publication rejects accidentally rendered forms or personal-data fields', () => {
  const settings = getOrderSettings();
  validateOrderPage(contactHtml, settings);
  for (const extra of ['<form method="post"></form>', '<input name="email">', '<textarea></textarea>', '<select></select>']) {
    assert.throws(() => validateOrderPage(contactHtml + extra, settings));
  }
  assert.throws(() => validateOrderPage('<div data-order-unavailable></div>', settings));
});

test('enabled publication rejects an artifact built with a different endpoint or mode', () => {
  const settings = getOrderSettings({ enabled: 'true', endpoint: 'https://orders.example.invalid/api/orders' });
  const form = '<form data-order-form method="post" enctype="multipart/form-data" action="https://orders.example.invalid/api/orders">';
  validateOrderPage(form + form, settings);
  assert.throws(() => validateOrderPage(contactHtml, settings));
  assert.throws(() => validateOrderPage((form + form).replaceAll('orders.example.invalid', 'other.example.invalid'), settings));
  assert.throws(() => validateOrderPage((form + form).replaceAll('method="post"', 'method="get"'), settings));
});
