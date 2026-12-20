import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Medication } from '../src/data/types.js';
import { normalize, parseActiveIngredients } from '../src/utils/text.js';

vi.mock('../src/data/loader.js', () => ({ waitForDataset: async () => 'ready', datasetStatus: () => ({}) }));
const { medicationStore } = await import('../src/data/store.js');
const { callTool } = await import('../src/tools.js');

const med = (name: string, ingredients: string, active = true, manufacturer = 'LAB A', registrationNumber = ''): Medication => ({
  name: normalize(name), nameRaw: name, manufacturer: normalize(manufacturer), manufacturerRaw: manufacturer, manufacturerCnpj: '',
  activeIngredients: parseActiveIngredients(ingredients), activeIngredientsRaw: ingredients,
  category: 'GENERICO', categoryRaw: 'Genérico', registrationNumber, registrationStatus: active ? 'VALIDO' : 'VENCIDO',
  therapeuticClass: '', processNumber: '',
} as unknown as Medication);

const run = async (name: string, args: unknown) => (await callTool(name, args))!.content[0].text;

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  medicationStore.load([
    ...Array.from({ length: 230 }, (_, i) => med(`DIPIRONA ${i}`, 'dipirona monoidratada', i < 120)),
    med('VICK VAPORUB', 'levomentol, cânfora', true, 'LAB B', '123456789'),
    med('VICKY', 'cafeína', true, 'LAB C'),
  ]);
});

describe('páginas e listas de medicamentos', () => {
  it('percorre a lista inteira sem repetir nem pular item', async () => {
    const seen: string[] = [];
    let offset = 0;
    for (let pages = 0; pages < 5; pages++) {
      const text = await run('search_by_active_ingredient', { ingredient_name: 'dipirona', active_only: false, limit: 100, offset });
      seen.push(...[...text.matchAll(/DIPIRONA \d+/g)].map(m => m[0]));
      const next = text.match(/com offset (\d+)\./);
      if (!next) break;
      offset = Number(next[1]);
    }
    expect(seen).toHaveLength(230);
    expect(new Set(seen).size).toBe(230);
  });

  it('continua a numeração e avisa quando a página passa do fim', async () => {
    const second = await run('get_manufacturer_medications', { manufacturer_name: 'lab a', limit: 100, offset: 100 });
    expect(second).toContain('Itens 101 a 200 de 230');
    expect(second).toMatch(/\n101\. /);
    expect(await run('list_generic_medications', { offset: 500 })).toContain('Não há itens depois do 232');
  });

  it('filtra só os registros ativos por fabricante e em genéricos', async () => {
    expect(await run('get_manufacturer_medications', { manufacturer_name: 'lab a', active_only: true })).toContain('20 de 120');
    expect(await run('list_generic_medications', { active_ingredient: 'dipirona', active_only: true })).toContain('20 de 120');
  });

  it('confere uma lista pelo nome inteiro, pelo princípio ativo e pelo registro', async () => {
    const text = await run('check_medication_list', { items: ['Vick', 'vick', 'CANFORA', 'Dipirona', '1.2345.6789.001-1', 'Nada|Aqui'] });
    expect(text).toContain('4 de 5 item(ns)');
    expect(text).toContain('| vick | nome | 1 | 0 | levomentol, cânfora | LAB B |');
    expect(text).toContain('| CANFORA | princípio ativo | 1 | 0 |');
    expect(text).toContain('| Dipirona | nome e princípio ativo | 120 | 110 |');
    expect(text).toContain('| 1.2345.6789.001-1 | registro do produto; apresentação não confirmada | 1 | 0 |');
    expect(text).toContain('**Sem resultado com essa grafia:** Nada|Aqui');
  });

  it('recusa lista vazia ou com mais de 50 itens', async () => {
    expect((await callTool('check_medication_list', { items: [] }))?.isError).toBe(true);
    expect((await callTool('check_medication_list', { items: Array(51).fill('dipirona') }))?.isError).toBe(true);
  });
});
