import type { MedicationPrice } from './types.js';
import { normalize } from '../utils/text.js';

export interface PriceGroup {
  product: string;
  substance: string;
  laboratory: string;
  category: string;
  registrationNumber: string;
  presentations: MedicationPrice[];
}

/** "500 mg" e "500MG" precisam casar. */
const compact = (s: string) => normalize(s).replace(/\s/g, '');

/** Preços da CMED, buscados direto pelo produto ou substância da própria tabela. */
export class PriceStore {
  private prices: MedicationPrice[] = [];
  private byRegistration = new Map<string, MedicationPrice[]>();

  load(prices: MedicationPrice[]): void {
    this.prices = prices;
    this.byRegistration = new Map();
    for (const p of prices) {
      const list = this.byRegistration.get(p.registrationNumber);
      if (list) list.push(p);
      else this.byRegistration.set(p.registrationNumber, [p]);
    }
  }

  getByRegistration(registrationNumber: string): MedicationPrice[] {
    return this.byRegistration.get(registrationNumber) ?? [];
  }

  /** Exige todas as palavras da busca no nome do produto ou na substância. */
  search(query: string, presentation?: string): PriceGroup[] {
    const q = normalize(query);
    const tokens = q.split(/\s+/);
    const wanted = presentation ? compact(presentation) : '';
    const groups = new Map<string, PriceGroup & { score: number }>();

    for (const p of this.prices) {
      const text = `${p.product} ${p.substance}`;
      if (!tokens.every(t => text.includes(t))) continue;
      if (wanted && !compact(p.presentation).includes(wanted)) continue;

      const key = `${p.registrationNumber}|${p.product}`;
      let group = groups.get(key);
      if (!group) {
        const score = p.product === q ? 4 : p.product.startsWith(q) ? 3 : p.substance === q ? 2 : p.substance.startsWith(q) ? 1 : 0;
        group = {
          product: p.productRaw,
          substance: p.substanceRaw,
          laboratory: p.laboratory,
          category: p.category,
          registrationNumber: p.registrationNumber,
          presentations: [],
          score,
        };
        groups.set(key, group);
      }
      group.presentations.push(p);
    }
    return [...groups.values()].sort((a, b) => b.score - a.score || a.product.localeCompare(b.product, 'pt-BR'));
  }
}

export const priceStore = new PriceStore();
