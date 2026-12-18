import type { Product } from '../types/erp.ts';

export interface IndexedProductSearchFields {
  normName: string;
  normCode: string;
  normBarcode: string;
  normBrand: string;
  normCategory: string;
  words: string[];
  combined: string;
}

const searchIndexCache = new WeakMap<Product, IndexedProductSearchFields>();

export function normalizeSearchText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

export function getProductSearchFields(product: Product): IndexedProductSearchFields {
  const cached = searchIndexCache.get(product);
  if (cached) return cached;

  const normName = normalizeSearchText(product.name || product.nameLower || '');
  const normCode = normalizeSearchText(product.internalCode || '');
  const normBarcode = normalizeSearchText(product.barcode || '');
  const normBrand = normalizeSearchText(product.brandName || '');
  const normCategory = normalizeSearchText(product.categoryName || '');
  const words = normName.split(/[\s\-_/.,()+*]+/).filter(Boolean);
  const combined = `${normName} ${normCode} ${normBarcode} ${normBrand} ${normCategory}`.trim();

  const entry: IndexedProductSearchFields = {
    normName,
    normCode,
    normBarcode,
    normBrand,
    normCategory,
    words,
    combined,
  };
  searchIndexCache.set(product, entry);
  return entry;
}

export function matchesProductTokens(product: Product, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const idx = getProductSearchFields(product);
  for (let i = 0; i < tokens.length; i += 1) {
    if (!idx.combined.includes(tokens[i])) return false;
  }
  return true;
}

export function scoreProductMatch(
  product: Product,
  normQuery: string,
  tokens: string[],
  stock = 0
): number {
  if (tokens.length === 0) return 1;
  const idx = getProductSearchFields(product);

  for (let i = 0; i < tokens.length; i += 1) {
    if (!idx.combined.includes(tokens[i])) return -1;
  }

  let score = 100;

  if (idx.normBarcode === normQuery || idx.normCode === normQuery) {
    score += 1200;
  } else if (idx.normName === normQuery) {
    score += 950;
  } else if (idx.normName.startsWith(normQuery)) {
    score += 650;
  } else if (
    (idx.normCode && idx.normCode.startsWith(normQuery)) ||
    (idx.normBarcode && idx.normBarcode.startsWith(normQuery))
  ) {
    score += 550;
  } else if (idx.normName.includes(normQuery)) {
    score += 260;
  }

  let wordPrefixMatches = 0;
  let allInName = true;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (!idx.normName.includes(t)) {
      allInName = false;
    }
    if (idx.words.some((w) => w.startsWith(t))) {
      wordPrefixMatches += 1;
    }
  }

  if (allInName) {
    score += 140;
  }
  if (wordPrefixMatches === tokens.length) {
    score += 340;
  } else {
    score += wordPrefixMatches * 35;
  }

  if (idx.words[0] && tokens[0] && idx.words[0].startsWith(tokens[0])) {
    score += 55;
  }

  if (stock > 0) {
    score += 35;
  }

  // Ligero desempate favoreciendo nombres más directos/cortos cuando el puntaje empata
  score += Math.max(0, 30 - Math.min(30, Math.floor(idx.normName.length / 2)));

  return score;
}

export function filterAndRankProducts<T extends { product: Product; stock?: number }>(
  items: T[],
  query: string,
  options?: { categoryId?: string; limit?: number }
): T[] {
  const categoryId = options?.categoryId ?? 'all';
  const maxItems = options?.limit ?? 60;
  const normQuery = normalizeSearchText(query);
  const tokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];

  if (tokens.length === 0) {
    if (categoryId === 'all') return items.slice(0, maxItems);
    const out: T[] = [];
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].product.categoryId === categoryId) {
        out.push(items[i]);
        if (out.length >= maxItems) break;
      }
    }
    return out;
  }

  const scored: Array<{ item: T; score: number }> = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (categoryId !== 'all' && item.product.categoryId !== categoryId) continue;
    const score = scoreProductMatch(item.product, normQuery, tokens, item.stock ?? 0);
    if (score >= 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const an = a.item.product.nameLower || a.item.product.name.toLowerCase();
    const bn = b.item.product.nameLower || b.item.product.name.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });

  return scored.slice(0, maxItems).map((s) => s.item);
}
