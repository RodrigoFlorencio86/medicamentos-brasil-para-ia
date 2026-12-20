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
  private byPresentation = new Map<string, MedicationPrice[]>();
  private byEan = new Map<string, MedicationPrice[]>();

  load(prices: MedicationPrice[]): void {
    this.prices = prices;
    this.byRegistration = new Map();
    this.byPresentation = new Map();
    this.byEan = new Map();
    const add = (map: Map<string, MedicationPrice[]>, key: string, p: MedicationPrice) => {
      if (!key) return;
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    };
    for (const p of prices) {
      add(this.byRegistration, p.registrationNumber, p);
      add(this.byPresentation, p.presentationCode, p);
      for (const ean of p.eans) add(this.byEan, ean, p);
    }
  }

  getByRegistration(registrationNumber: string): MedicationPrice[] {
    return this.byRegistration.get(registrationNumber) ?? [];
  }

  /** Apresentação pelo número completo, de 13 dígitos. Pode haver mais de uma linha com o mesmo número. */
  getByPresentation(code: string): MedicationPrice[] {
    return this.byPresentation.get(code.replace(/\D/g, '')) ?? [];
  }

  /** Apresentação pelo código de barras, em qualquer uma das três colunas de EAN da lista. */
  getByEan(ean: string): MedicationPrice[] {
    return this.byEan.get(ean.replace(/\D/g, '')) ?? [];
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
