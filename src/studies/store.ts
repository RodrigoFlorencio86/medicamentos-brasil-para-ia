/**
 * Estudos da GenSearch Me sobre o que as IAs respondem. Cada arquivo de
 * assets/estudos é um estudo já publicado e conferido por uma pessoa: só entram
 * números públicos, e nunca uma marca nomeada em resultado negativo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ASSETS_DIR } from '../config.js';
import { medicationStore } from '../data/store.js';
import { normalize } from '../utils/text.js';

export const STUDY_NOTICE = 'Mede o que as IAs respondem. Não avalia nem recomenda medicamentos.';

const line = z.string().trim().min(1);
const percent = z.number().min(0).max(100);

const studySchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{3,60}$/),
  title: line,
  summary: line,
  collectedAt: z.iso.date(),
  url: z.url({ protocol: /^https$/, hostname: /^www\.gensearch\.me$/ }).optional(),
  base: z.strictObject({
    answers: z.int().positive(),
    models: z.int().positive(),
    questions: z.int().positive(),
    repetitions: z.int().positive(),
  }),
  molecules: z.array(line),
  keywords: z.array(line),
  highlights: z.array(z.strictObject({ percent, label: line, base: line })).min(1).max(3),
  charts: z.array(z.strictObject({
    /** Nome curto no seletor do cartão */
    tab: line,
    title: line,
    base: line,
    /** Com ele, os nomes do gráfico entram na busca */
    entity: z.enum(['marca', 'laboratório', 'molécula']).optional(),
    bars: z.array(z.strictObject({
      label: line,
      percent,
      count: line,
      /** Soma de vários nomes: não é encontrada pela busca */
      group: z.boolean().optional(),
    })).min(1).max(10),
  })).min(1).max(4),
  limits: z.array(line).min(1),
});

export type Study = z.output<typeof studySchema>;

export const parseStudy = (json: string): Study => studySchema.parse(JSON.parse(json));

function loadStudies(): Study[] {
  const dir = path.join(ASSETS_DIR, 'estudos');
  return fs.readdirSync(dir)
    .filter(file => file.endsWith('.json'))
    .map(file => {
      const study = parseStudy(fs.readFileSync(path.join(dir, file), 'utf8'));
      if (`${study.id}.json` !== file) throw new Error(`O estudo ${study.id} está no arquivo ${file}`);
      return study;
    })
    .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt) || a.title.localeCompare(b.title));
}

/** Do mais novo para o mais antigo. */
export const studies: readonly Study[] = loadStudies();

const words = (text: string) => ` ${normalize(text).replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** Compara por palavra: "ozemp" acha "Ozempic", e "ems" não acha "sistemas". */
const matches = (query: string, name: string) => {
  const [q, n] = [words(query), words(name)];
  return q.trim().length >= 2 && (n.includes(q.trimEnd()) || q.includes(n));
};

/** Palavras que quase todo fabricante tem no nome */
const GENERIC_NAME = /^(laborat|farma|industri|brasil|produtos|quimic|comerci|import|ltda)/;

export interface StudyMatch {
  study: Study;
  /** Nome encontrado nos números publicados */
  results: Array<{ label: string; entity: string; percent: number; count: string; chart: string }>;
  /** Molécula ou assunto do estudo */
  topics: string[];
  /** Sem o nome nos resultados: moléculas do estudo ligadas a ele por registro ativo na Anvisa */
  viaAnvisa: string[];
}

export function searchStudies(query: string): StudyMatch[] {
  return studies.map(study => {
    const results = study.charts.flatMap(chart => chart.entity
      ? chart.bars
        .filter(bar => !bar.group && matches(query, bar.label))
        .map(({ label, percent, count }) => ({ label, entity: chart.entity!, percent, count, chart: chart.title }))
      : []);
    const topics = [...study.molecules, ...study.keywords, study.title].filter(t => matches(query, t));
    const viaAnvisa = results.length > 0 || topics.length > 0 || GENERIC_NAME.test(words(query).trim())
      ? []
      : study.molecules.filter(molecule => medicationStore.searchByIngredient(molecule).some(m =>
        m.registrationStatus === 'VALIDO' && (matches(query, m.name) || matches(query, m.manufacturer))));
    return { study, results, topics, viaAnvisa };
  }).filter(m => m.results.length > 0 || m.topics.length > 0 || m.viaAnvisa.length > 0);
}
