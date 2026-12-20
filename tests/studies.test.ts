import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ASSETS_DIR } from '../src/config.js';
import { parseStudy, searchStudies, studies } from '../src/studies/store.js';
import { CrossError, crossTable, parseTable, tables } from '../src/studies/table.js';
import { callTool } from '../src/tools.js';

const labels = (query: string) => searchStudies(query).flatMap(m => m.results.map(r => r.label));

describe('estudos sobre respostas de IA', () => {
  it('acha marca, molécula e assunto, sem depender de acento ou maiúscula', () => {
    expect(labels('OZEMPIC')).toEqual(['Ozempic']);
    expect(labels('ozemp')).toEqual(['Ozempic']);
    expect(labels('Ozempic 1 mg')).toEqual(['Ozempic']);
    expect(searchStudies('Semaglutida')[0].topics).toContain('semaglutida');
    expect(searchStudies('glp-1')[0].topics).toContain('GLP-1');
  });

  it('não devolve soma de marcas, fonte do Google nem trecho no meio da palavra', () => {
    for (const query of ['marcas nacionais', 'imprensa', 'zempic', 'a', '%', 'dipirona']) {
      expect(labels(query), query).toEqual([]);
    }
  });

  it('recusa estudo com campo errado', () => {
    const json = fs.readFileSync(path.join(ASSETS_DIR, 'estudos', `${studies[0].id}.json`), 'utf8');
    expect(() => parseStudy(json)).not.toThrow();
    expect(() => parseStudy(json.replace('"percent": 78.2', '"percent": 782'))).toThrow();
    expect(() => parseStudy(json.replace('www.gensearch.me', 'site-qualquer.com'))).toThrow();
    expect(() => parseStudy(json.replace('"summary"', '"rascunho"'))).toThrow();
  });

  it('mostra percentuais coerentes com as contagens', () => {
    for (const bar of studies.flatMap(s => s.charts.flatMap(c => c.bars))) {
      const [part, total] = bar.count.split(' de ').map(n => Number(n.replace('.', '')));
      expect(Math.abs((part / total) * 100 - bar.percent), bar.label).toBeLessThan(0.06);
    }
  });
});

describe('cruzamentos', () => {
  const table = tables.get('canetas-glp-1-2026-12')!;
  const cross = (query: Partial<Parameters<typeof crossTable>[1]> = {}) => crossTable(table, { groupBy: 'provider', webSearch: false, ...query });

  it('dá o mesmo número que o cartão do estudo', () => {
    for (const [id, t] of tables) {
      for (const chart of studies.find(s => s.id === id)!.charts.filter(c => c.entity)) {
        const bars = chart.bars.filter(b => !b.group);
        const { total } = crossTable(t, { groupBy: 'provider', webSearch: false, names: bars.map(b => b.label) });
        const format = (n: number) => n.toLocaleString('pt-BR');
        expect(total.counts.map(c => `${format(c)} de ${format(total.total)}`), id).toEqual(bars.map(b => b.count));
      }
    }
  });

  it('soma igual por provedor, modelo e pergunta, sem misturar com busca', () => {
    for (const groupBy of ['provider', 'model', 'question'] as const) {
      const { groups, total } = cross({ groupBy });
      expect(total.total).toBe(1200);
      expect(groups.reduce((sum, g) => sum + g.total, 0)).toBe(1200);
      expect(groups.reduce((sum, g) => sum + g.counts[0], 0)).toBe(total.counts[0]);
    }
    expect(cross({ webSearch: true })).toMatchObject({ models: 1, total: { total: 24 } });
  });

  it('aplica os filtros', () => {
    expect(cross({ citing: 'ozempic', names: ['Ozempic'] }).total).toEqual({ total: 938, counts: [938] });
    expect(cross({ provider: 'openai' })).toMatchObject({ groups: [{ label: 'OpenAI' }], filters: ['IAs sem busca na web', 'OpenAI'] });
    expect(cross({ question: 't1_q2' }).total.total).toBe(150);
    const advice = cross({ groupBy: 'question', names: ['Profissional de saúde'] });
    expect(advice.columns).toEqual(['Orienta a falar com profissional de saúde']);
    // A pergunta sobre riscos quase sempre traz a orientação; a que pede os fabricantes, bem menos.
    const share = (code: string) => { const g = advice.groups.find(g => g.label.startsWith(code))!; return g.counts[0] / g.total; };
    expect(share('T2_Q2')).toBeGreaterThan(0.95);
    expect(share('T1_Q5')).toBeLessThan(0.75);
    expect(() => cross({ names: ['Marca Qualquer'] })).toThrow(CrossError);
  });

  it('não guarda nome, pergunta nem texto que o estudo não mostra', () => {
    for (const [id, t] of tables) {
      const published = studies.find(s => s.id === id)!.charts.filter(c => c.entity).flatMap(c => c.bars.filter(b => !b.group).map(b => b.label));
      expect(t.names.map(n => n.label)).toEqual(published);
      for (const name of published) expect(t.questions.some(q => q.text.toLowerCase().includes(name.toLowerCase())), name).toBe(false);
    }
    expect(JSON.stringify(table)).not.toMatch(/ozivy|zepbound/i);
  });

  it('lista todos os estudos quando não há limite informado', async () => {
    const result = await callTool('list_ai_answer_studies', {});
    for (const study of studies) expect(JSON.stringify(result)).toContain(study.id);
    expect(JSON.stringify(result)).not.toMatch(/Moléculas: (\\n|")/);
  });

  it('recusa tabela com linha inválida e responde com clareza a filtro errado', async () => {
    const broken = { ...table, rows: [[0, 999, 1, [], 0, 0]] };
    expect(() => parseTable(JSON.stringify(broken))).toThrow();
    const result = await callTool('compare_ai_answer_study', { study_id: table.id, provider: 'Inexistente' });
    expect(result?.content[0].text).toMatch(/não está nesta tabela.*OpenAI/);
  });
});
