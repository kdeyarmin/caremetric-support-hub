import { readFileSync } from 'node:fs';
import { parseAppCatalog } from '../app-catalog-sync.mjs';
import { useAppCatalogFacts, resetAppCatalogFacts } from '../agents/content/facts.mjs';

export const fixedIntelCatalog = JSON.parse(readFileSync(new URL('./intel-fixed-catalog.json', import.meta.url), 'utf8'));
export function loadFixedIntelFacts() { return useAppCatalogFacts('caremetric-intel', parseAppCatalog(structuredClone(fixedIntelCatalog), 'caremetric-intel')); }
export { resetAppCatalogFacts };
