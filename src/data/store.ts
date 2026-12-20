import type { Medication } from './types.js';
import { normalize } from '../utils/text.js';

/** Palavras do texto entre espaços, para achar um nome inteiro sem casar com pedaço de palavra. */
const words = (s: string) => ` ${normalize(s).split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `;

/** Ordena registros ativos antes dos inativos */
const byActive = (a: Medication, b: Medication) =>
  Number(b.registrationStatus === 'VALIDO') - Number(a.registrationStatus === 'VALIDO');

/**
 * Store em memória com 5 índices de busca para sub-milissegundo performance
 */
export class MedicationStore {
  private medications: Medication[] = [];
  private generics: Medication[] = [];
  // Textos prontos para conferir listas: nome e cada princípio ativo
  private nameWords: string[] = [];
  private ingredientWords: string[] = [];
  private byWord = new Map<string, number[]>();

  // Índice 1: por tokens do nome (pode mapear para múltiplos medicamentos)
  private byName = new Map<string, Set<number>>();
  // Índice 2: por número de registro (único)
  private byRegistration = new Map<string, number>();
  // Índice 3: por princípio ativo (cada ingrediente → medicamentos)
  private byActiveIngredient = new Map<string, Set<number>>();
  // Índice 4: por fabricante normalizado
  private byManufacturer = new Map<string, Set<number>>();
  // Índice 5: por classe terapêutica
  private byTherapeuticClass = new Map<string, Set<number>>();

  /** Carrega medicamentos e reconstrói todos os índices */
  load(meds: Medication[]): void {
    this.medications = meds;
    this.nameWords = meds.map(m => words(m.name));
    this.ingredientWords = meds.map(m => m.activeIngredients.map(words).join('|'));
    this.byWord.clear();
    for (let i = 0; i < meds.length; i++) {
      for (const word of new Set(`${this.nameWords[i]} ${this.ingredientWords[i]}`.match(/[a-z0-9]+/g))) {
        const list = this.byWord.get(word);
        if (list) list.push(i);
        else this.byWord.set(word, [i]);
      }
    }

    // Reconstruir índices
    this.byName.clear();
    this.byRegistration.clear();
    this.byActiveIngredient.clear();
    this.byManufacturer.clear();
    this.byTherapeuticClass.clear();
    this.generics = [];

    for (let i = 0; i < meds.length; i++) {
      const med = meds[i];
      this.indexMedication(i, med);
    }
  }

  private indexMedication(idx: number, med: Medication): void {
    // Índice por nome — indexar cada token do nome
    const nameTokens = med.name.split(/\s+/).filter(t => t.length >= 2);
    for (const token of nameTokens) {
      if (!this.byName.has(token)) this.byName.set(token, new Set());
      this.byName.get(token)!.add(idx);
    }
    // Também indexar pelo nome completo normalizado
    if (!this.byName.has(med.name)) this.byName.set(med.name, new Set());
    this.byName.get(med.name)!.add(idx);

    // Índice por registro
    if (med.registrationNumber) this.byRegistration.set(med.registrationNumber, idx);

    // Índice por princípio ativo
    for (const ingredient of med.activeIngredients) {
      if (!this.byActiveIngredient.has(ingredient)) {
        this.byActiveIngredient.set(ingredient, new Set());
      }
      this.byActiveIngredient.get(ingredient)!.add(idx);
    }

    // Índice por fabricante
    if (med.manufacturer) {
      if (!this.byManufacturer.has(med.manufacturer)) {
        this.byManufacturer.set(med.manufacturer, new Set());
      }
      this.byManufacturer.get(med.manufacturer)!.add(idx);
    }

    // Índice por classe terapêutica
    if (med.therapeuticClass) {
      const cls = normalize(med.therapeuticClass);
      if (!this.byTherapeuticClass.has(cls)) {
        this.byTherapeuticClass.set(cls, new Set());
      }
      this.byTherapeuticClass.get(cls)!.add(idx);
    }

    // Array de genéricos
    if (med.category === 'GENERICO') {
      this.generics.push(med);
    }
  }

  // ============================================================
  // Métodos de busca
  // ============================================================

  /**
   * Busca por nome ou princípio ativo, ordenada por relevância.
   * No empate, registros ativos vêm primeiro.
   */
  search(query: string, limit: number = 10): Medication[] {
    const normalizedQuery = normalize(query);
    const tokens = normalizedQuery.split(/\s+/).filter(t => t.length >= 2);

    const scores = new Map<number, number>();

    // Busca exata por nome completo normalizado
    const exactMatches = this.byName.get(normalizedQuery);
    if (exactMatches) {
      for (const idx of exactMatches) scores.set(idx, (scores.get(idx) ?? 0) + 10);
    }

    // Busca por tokens no nome
    for (const token of tokens) {
      const matches = this.byName.get(token);
      if (matches) {
        for (const idx of matches) scores.set(idx, (scores.get(idx) ?? 0) + 3);
      }
      // Busca parcial por prefixo nos nomes indexados
      for (const [key, idxSet] of this.byName) {
        if (key !== token && key.startsWith(token)) {
          for (const idx of idxSet) scores.set(idx, (scores.get(idx) ?? 0) + 2);
        } else if (key !== token && key.includes(token)) {
          for (const idx of idxSet) scores.set(idx, (scores.get(idx) ?? 0) + 1);
        }
      }
    }

    // Busca por princípio ativo
    for (const token of tokens) {
      const matches = this.byActiveIngredient.get(token);
      if (matches) {
        for (const idx of matches) scores.set(idx, (scores.get(idx) ?? 0) + 5);
      }
      for (const [key, idxSet] of this.byActiveIngredient) {
        if (key !== token && key.startsWith(token)) {
          for (const idx of idxSet) scores.set(idx, (scores.get(idx) ?? 0) + 4);
        }
      }
    }

    // Ordenar por score e retornar
    const sorted = Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1] || byActive(this.medications[a[0]], this.medications[b[0]]))
      .slice(0, limit)
      .map(([idx]) => this.medications[idx]);

    return sorted;
  }

  /**
   * Busca por número de registro. Aceita o número completo da embalagem
   * (13 dígitos, com ou sem pontos): a base usa só os 9 primeiros.
   */
  getByRegistration(registrationNumber: string): Medication | undefined {
    const idx = this.byRegistration.get(registrationNumber.replace(/\D/g, '').slice(0, 9));
    return idx !== undefined ? this.medications[idx] : undefined;
  }

  /**
   * Confere um item de lista, sem aproximação: número de registro, ou nome que
   * aparece inteiro, palavra por palavra, no produto ou em um princípio ativo.
   */
  match(item: string): { by: string; found: Medication[] } {
    if (/^[\d.\-/\s]+$/.test(item) && item.replace(/\D/g, '').length >= 9) {
      const med = this.getByRegistration(item);
      return { by: 'registro', found: med ? [med] : [] };
    }
    const wanted = words(item);
    if (wanted.trim() === '') return { by: '', found: [] };
    let inName = false;
    let inIngredient = false;
    // Parte da palavra mais rara, para não percorrer a base inteira
    const candidates = wanted.trim().split(' ').map(w => this.byWord.get(w) ?? []).reduce((a, b) => (b.length < a.length ? b : a));
    const found = candidates.filter(i => {
      const name = this.nameWords[i].includes(wanted);
      const ingredient = this.ingredientWords[i].includes(wanted);
      inName ||= name;
      inIngredient ||= ingredient;
      return name || ingredient;
    }).map(i => this.medications[i]);
    return { by: [inName && 'nome', inIngredient && 'princípio ativo'].filter(Boolean).join(' e '), found: found.sort(byActive) };
  }

  /** Busca medicamentos por princípio ativo */
  searchByIngredient(ingredient: string): Medication[] {
    const normalized = normalize(ingredient);
    const results = new Set<number>();

    // Busca exata
    const exact = this.byActiveIngredient.get(normalized);
    if (exact) for (const idx of exact) results.add(idx);

    // Busca por prefixo
    for (const [key, idxSet] of this.byActiveIngredient) {
      if (key.startsWith(normalized) || key.includes(normalized)) {
        for (const idx of idxSet) results.add(idx);
      }
    }

    return Array.from(results)
      .map(idx => this.medications[idx])
      .sort(byActive);
  }

  /** Retorna medicamentos de um fabricante */
  getByManufacturer(manufacturerName: string): Medication[] {
    const normalized = normalize(manufacturerName);
    const results = new Set<number>();

    const exact = this.byManufacturer.get(normalized);
    if (exact) for (const idx of exact) results.add(idx);

    // Busca parcial
    for (const [key, idxSet] of this.byManufacturer) {
      if (key !== normalized && (key.includes(normalized) || normalized.includes(key))) {
        for (const idx of idxSet) results.add(idx);
      }
    }

    return Array.from(results)
      .map(idx => this.medications[idx])
      .sort(byActive);
  }

  /** Lista todos os fabricantes com contagem */
  listManufacturers(activeOnly: boolean = false): Array<{ name: string; nameRaw: string; medicationCount: number; activeCount: number }> {
    const result: Array<{ name: string; nameRaw: string; medicationCount: number; activeCount: number }> = [];

    for (const [name, idxSet] of this.byManufacturer) {
      const meds = Array.from(idxSet).map(idx => this.medications[idx]);
      const activeCount = meds.filter(m => m.registrationStatus === 'VALIDO').length;
      if (activeOnly && activeCount === 0) continue;
      const nameRaw = meds[0]?.manufacturerRaw ?? name;
      result.push({ name, nameRaw, medicationCount: meds.length, activeCount });
    }

    return result.sort((a, b) => a.nameRaw.localeCompare(b.nameRaw, 'pt-BR'));
  }

  /** Retorna genéricos, opcionalmente filtrados por princípio ativo */
  listGenerics(activeIngredient?: string): Medication[] {
    if (!activeIngredient) return [...this.generics].sort(byActive);

    const normalized = normalize(activeIngredient);
    return this.generics
      .filter(m => m.activeIngredients.some(ing => ing.includes(normalized)))
      .sort(byActive);
  }

  /** Lista classes terapêuticas com contagem */
  listTherapeuticClasses(): Array<{ code: string; medicationCount: number }> {
    const result: Array<{ code: string; medicationCount: number }> = [];
    for (const [code, idxSet] of this.byTherapeuticClass) {
      result.push({ code, medicationCount: idxSet.size });
    }
    return result.sort((a, b) => b.medicationCount - a.medicationCount);
  }
}

// Instância global do store (singleton)
export const medicationStore = new MedicationStore();
