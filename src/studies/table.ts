/**
 * Cruzamentos feitos na tabela de um estudo, que tem uma linha por resposta e
 * nunca o texto dela. A conta é feita aqui, para a IA não precisar contar.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ASSETS_DIR } from '../config.js';
import { normalize } from '../utils/text.js';
import { studies } from './store.js';

const line = z.string().trim().min(1);
const index = z.int().nonnegative();
const flag = z.union([z.literal(0), z.literal(1)]);

const tableSchema = z.strictObject({
  id: line,
  questions: z.array(z.strictObject({ code: line, text: line })).min(1),
  models: z.array(z.strictObject({ name: line, provider: line, webSearch: z.boolean() })).min(1),
  /** Só os nomes que o estudo já mostra em separado */
  names: z.array(z.strictObject({ label: line, entity: line })).min(1),
  /** [pergunta, modelo, repetição, nomes citados, cita outra marca, orienta a falar com profissional de saúde] */
  rows: z.array(z.tuple([index, index, z.int().positive(), z.array(index), flag, flag])).min(1),
}).refine(
  t => t.rows.every(([q, m, , names]) => q < t.questions.length && m < t.models.length && names.every(n => n < t.names.length)),
  'linha aponta para pergunta, modelo ou nome que não existe',
);

export type StudyTable = z.output<typeof tableSchema>;

export const parseTable = (json: string): StudyTable => tableSchema.parse(JSON.parse(json));

function loadTables(): Map<string, StudyTable> {
  const dir = path.join(ASSETS_DIR, 'estudos', 'tabelas');
  return new Map(fs.readdirSync(dir).filter(file => file.endsWith('.json')).map(file => {
    const table = parseTable(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (`${table.id}.json` !== file || !studies.some(s => s.id === table.id)) throw new Error(`Tabela sem estudo correspondente: ${file}`);
    return [table.id, table];
  }));
}

export const tables: ReadonlyMap<string, StudyTable> = loadTables();

export const OTHER_BRANDS = 'Outras marcas';
export const HEALTH_PROFESSIONAL = 'Orienta a falar com profissional de saúde';

export const GROUPS = { provider: 'provedor de IA', model: 'modelo de IA', question: 'pergunta' } as const;

export interface CrossQuery {
  groupBy: keyof typeof GROUPS;
  webSearch: boolean;
  names?: string[];
  citing?: string;
  provider?: string;
  model?: string;
  question?: string;
}

export interface CrossResult {
  columns: string[];
  /** Do maior para o menor na primeira coluna; por pergunta, na ordem do estudo */
  groups: Array<{ label: string; total: number; counts: number[] }>;
  total: { total: number; counts: number[] };
  models: number;
  /** Filtros aplicados, com os nomes como estão na tabela */
  filters: string[];
}

/** Filtro que não existe na tabela: a mensagem diz o que existe. */
export class CrossError extends Error {}

/** Nome exato primeiro. Se o pedaço informado casa com mais de uma opção, pede para escolher em vez de pegar a primeira. */
function pick<T>(what: string, query: string, options: readonly T[], label: (option: T) => string): T {
  const exact = options.find(o => normalize(label(o)) === normalize(query));
  if (exact !== undefined) return exact;
  const words = (s: string) => ` ${normalize(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const partial = options.filter(o => words(label(o)).includes(words(query)));
  const labels = [...new Set(partial.map(label))];
  if (labels.length > 1) {
    throw new CrossError(`${what} "${query}" corresponde a ${labels.length} opções nesta tabela: ${labels.join(', ')}. Pergunte qual é e repita a consulta com o nome completo.`);
  }
  if (partial.length === 0) {
    throw new CrossError(`${what} "${query}" não está nesta tabela. Opções: ${[...new Set(options.map(label))].join(', ')}.`);
  }
  return partial[0];
}

export function crossTable(table: StudyTable, query: CrossQuery): CrossResult {
  type Row = StudyTable['rows'][number];
  const measures: Array<{ label: string; has: (row: Row) => boolean }> = [
    ...table.names.map((name, i) => ({ label: name.label, has: (row: Row) => row[3].includes(i) })),
    { label: OTHER_BRANDS, has: row => row[4] === 1 },
    { label: HEALTH_PROFESSIONAL, has: row => row[5] === 1 },
  ];
  const measure = (name: string) => pick('O nome', name, measures, m => m.label);
  const columns = query.names?.length ? [...new Set(query.names.map(measure))] : measures.slice(0, Math.min(table.names.length, 8));

  const layer = table.models.filter(m => m.webSearch === query.webSearch);
  const provider = query.provider === undefined ? undefined : pick('O provedor', query.provider, layer, m => m.provider).provider;
  const model = query.model === undefined ? undefined : pick('O modelo', query.model, layer, m => m.name).name;
  const question = query.question === undefined ? undefined : pick('A pergunta', query.question, table.questions, q => q.code);
  const citing = query.citing === undefined ? undefined : measure(query.citing);

  const rows = table.rows.filter(row => {
    const m = table.models[row[1]];
    return m.webSearch === query.webSearch
      && (provider === undefined || m.provider === provider)
      && (model === undefined || m.name === model)
      && (question === undefined || table.questions[row[0]] === question)
      && (citing === undefined || citing.has(row));
  });

  const summarize = (subset: Row[]) => ({ total: subset.length, counts: columns.map(c => subset.filter(c.has).length) });
  const byLabel = new Map<string, Row[]>();
  for (const row of rows) {
    const { name, provider: from } = table.models[row[1]];
    const { code, text } = table.questions[row[0]];
    const label = { provider: from, model: name, question: `${code}: ${text}` }[query.groupBy];
    const group = byLabel.get(label);
    if (group) group.push(row);
    else byLabel.set(label, [row]);
  }
  const groups = [...byLabel].map(([label, subset]) => ({ label, ...summarize(subset) }));
  if (query.groupBy !== 'question') {
    groups.sort((a, b) => b.counts[0] / b.total - a.counts[0] / a.total || b.total - a.total || a.label.localeCompare(b.label));
  }
  return {
    columns: columns.map(c => c.label),
    groups,
    total: summarize(rows),
    models: new Set(rows.map(r => r[1])).size,
    filters: [
      query.webSearch ? 'IAs com busca na web' : 'IAs sem busca na web',
      ...(provider ? [provider] : []),
      ...(model ? [model] : []),
      ...(question ? [`pergunta ${question.code}`] : []),
      ...(citing ? [`só respostas que citam ${citing.label}`] : []),
    ],
  };
}
