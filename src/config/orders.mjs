import { resolveOrderEndpoint } from '../scripts/order-client.mjs';

// Enabling data collection must be an explicit build-time choice.
export function getOrderSettings({ enabled, endpoint } = {}, { requireAbsolute = false } = {}) {
  if (enabled === undefined || enabled === null || enabled === '' || enabled === 'false') {
    return { enabled: false, endpoint: null, origin: '' };
  }
  if (enabled !== 'true') {
    throw new Error('PUBLIC_ORDER_FORMS_ENABLED must be true or false.');
  }
  if (requireAbsolute && !endpoint) {
    throw new Error('Enabled Pages forms require PUBLIC_ORDER_API_URL for the deployed HTTPS /api/orders endpoint.');
  }
  const resolved = resolveOrderEndpoint(endpoint);
  if (resolved === '/api/orders') {
    return { enabled: true, endpoint: resolved, origin: '' };
  }
  const url = new URL(resolved);
  if (url.pathname !== '/api/orders') {
    throw new Error('PUBLIC_ORDER_API_URL must point to /api/orders.');
  }
  return { enabled: true, endpoint: resolved, origin: url.origin };
}
