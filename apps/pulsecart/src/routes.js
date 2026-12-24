export function normalizePath(pathname) {
  if (!pathname) return '/';
  let normalized = pathname;
  while (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized || '/';
}

export function resolveRouteLabel(method, pathname) {
  const route = normalizePath(pathname);

  if (method === 'GET') {
    if (route === '/' || route === '/index.html') return '/';
    if (route === '/api/products') return '/api/products';
    if (/^\/api\/orders\/[^/]+$/.test(route)) return '/api/orders/:id';
    if (route === '/api/chaos') return '/api/chaos';
  }

  if (method === 'POST') {
    if (route === '/api/orders') return '/api/orders';
    if (route === '/api/chaos') return '/api/chaos';
  }

  return 'unmatched';
}
