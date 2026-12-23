export type ErpRefreshScope =
  | 'org'
  | 'catalog_meta'
  | 'products'
  | 'customers'
  | 'users'
  | 'inventory'
  | 'compras'
  | 'sales'
  | 'sunat'
  | 'all';

const EVENT_NAME = 'erp:data-refresh';

export function notifyErpRefreshed(scope: ErpRefreshScope = 'all'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ErpRefreshScope>(EVENT_NAME, { detail: scope }));
}

export function subscribeErpRefresh(
  handler: (scope: ErpRefreshScope) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<ErpRefreshScope>;
    handler(custom.detail ?? 'all');
  };
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}
