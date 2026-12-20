import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { BULAS_DIR } from '../config.js';
import { normalize } from '../utils/text.js';
import { leafletUse, ROUTES, type LeafletUse, type Route } from './leaflet-routes.js';
import { priceStore } from './price-store.js';

export const AUDIENCES = ['paciente', 'profissional'] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * Seções das bulas, com o começo do título de cada uma (RDC 47/2009), sem acento.
 * As que não têm rótulo só marcam onde a seção anterior termina.
 */
const SECTION_DEFS = [
  { key: 'indicacao', label: 'Indicações', titles: ['para que este medicamento', 'indicacoes', 'indicacao'] },
  { key: 'eficacia', label: 'Resultados de eficácia', titles: ['resultados de eficacia'] },
  { key: 'como_funciona', label: 'Como funciona', titles: ['como este medicamento funciona', 'caracteristicas farmacologicas'] },
  { key: 'contraindicacoes', label: 'Contraindicações', titles: ['quando nao devo usar', 'contraindicac', 'contra-indicac'] },
  { key: 'advertencias', label: 'Advertências e precauções', titles: ['o que devo saber antes', 'advertencias'] },
  { key: 'interacoes', label: 'Interações medicamentosas', titles: ['interacoes medicamentosas', 'interacoes'] },
  { key: 'armazenamento', label: 'Armazenamento', titles: ['onde, como e por quanto', 'onde como e por quanto', 'cuidados de armazenamento', 'cuidados de conservacao'] },
  { key: 'como_usar', label: 'Como usar', titles: ['como devo usar', 'posologia'] },
  { key: 'esquecimento', label: 'Esquecimento de dose', titles: ['o que devo fazer quando eu me esquecer', 'o que devo fazer quando'] },
  { key: 'reacoes_adversas', label: 'Reações adversas', titles: ['quais os males', 'quais males', 'reacoes adversas'] },
  { key: 'superdose', label: 'Superdose', titles: ['o que fazer se alguem usar', 'superdose', 'superdosagem'] },
  { key: 'fim', label: '', titles: ['dizeres legais', 'identificacao do medicamento', 'informacoes tecnicas aos', 'informacoes ao paciente'] },
] as const;

type SectionKey = Exclude<(typeof SECTION_DEFS)[number]['key'], 'fim'>;
export const SECTIONS = SECTION_DEFS.filter(s => s.key !== 'fim').map(s => s.key) as [SectionKey, ...SectionKey[]];
export const sectionLabel = (key: SectionKey) => SECTION_DEFS.find(s => s.key === key)!.label;

export interface Leaflet {
  file: string;
  registration: string;
  name: string;
  /** Nome e princípio ativo sem acento, para a busca */
  nameKey: string;
  ingredientKey: string;
  ingredient: string;
  company: string;
  audience: Audience;
  publishedAt: string;
  extractedAt: string;
  complete: boolean;
}

let cache: { stamp: string; leaflets: Leaflet[] } = { stamp: '', leaflets: [] };

/** Bulas vigentes do índice. Relê só quando o arquivo muda; sem a pasta, devolve uma lista vazia. */
export function leaflets(): Leaflet[] {
  const file = path.join(BULAS_DIR, 'indice.csv');
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) return (cache = { stamp: '', leaflets: [] }).leaflets;
  const stamp = `${stat.mtimeMs}-${stat.size}`;
  if (stamp === cache.stamp) return cache.leaflets;
  try {
    const rows = parse(fs.readFileSync(file, 'utf8'), { columns: true, delimiter: ';', bom: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true }) as Record<string, string>[];
    cache = {
      stamp,
      leaflets: rows
        .filter(r => r.atual === '1' && r.arquivo_md && !(r.registro ?? '').startsWith(TEST_COMPANY) && (AUDIENCES as readonly string[]).includes(r.tipo))
        .map(r => ({
          file: r.arquivo_md, registration: (r.registro ?? '').replace(/\D/g, '').slice(0, 9), name: r.nome ?? '', ingredient: r.principio_ativo ?? '',
          nameKey: normalize(r.nome ?? ''), ingredientKey: normalize(r.principio_ativo ?? ''),
          company: r.empresa ?? '', audience: r.tipo as Audience, publishedAt: r.data_anvisa ?? '', extractedAt: r.extraido_em ?? '', complete: r.situacao === 'ok',
        })),
    };
  } catch (error) {
    // O extrator pode estar gravando o índice agora: fica a última leitura boa, e a próxima consulta tenta de novo.
    console.error('[Bulas] índice ilegível', error);
  }
  return cache.leaflets;
}

/** Associação: mais de um princípio ativo. */
const isCombination = (l: Leaflet) => /[+,;]/.test(`${l.name} ${l.ingredient}`);
/** Empresa fictícia que a Anvisa usa para testar o próprio sistema. */
const TEST_COMPANY = '16725';

const wordsOf = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean);

export interface LeafletSearch {
  /** Da mais completa e recente para a mais antiga */
  found: Leaflet[];
  /** Associações com o princípio ativo pedido, que ficaram de fora porque a bula delas é outra */
  combinations: number;
}

const registrations = (list: Leaflet[]) => new Set(list.map(l => l.registration)).size;

/**
 * As bulas que atendem ao nome, ao princípio ativo ou ao registro.
 * Para uma marca, só ela. Para um princípio ativo, todos os produtos que só têm ele; as
 * associações entram apenas quando não há outro.
 */
export function searchLeaflets(query: string): LeafletSearch {
  const digits = query.replace(/[\s./-]/g, '');
  const result = (list: Leaflet[], combinations = 0): LeafletSearch => ({
    found: list.sort((a, b) => Number(b.complete) - Number(a.complete) || b.publishedAt.localeCompare(a.publishedAt)),
    combinations,
  });
  if (/^\d{9,13}$/.test(digits)) return result(leaflets().filter(l => l.registration === digits.slice(0, 9)));

  const q = normalize(query);
  const words = wordsOf(q);
  if (words.length === 0) return result([]);
  const has = (text: string) => {
    const own = wordsOf(text);
    return words.every(w => own.includes(w));
  };
  const exact = (l: Leaflet) => l.nameKey === q;
  const byName = leaflets().filter(l => has(l.nameKey));
  const byIngredient = leaflets().filter(l => has(l.ingredientKey));
  if (byIngredient.length === 0) {
    const same = byName.filter(exact);
    return result(same.length ? same : byName);
  }
  const all = [...new Set([...byIngredient, ...byName])];
  const single = all.filter(l => exact(l) || !isCombination(l));
  return single.length ? result(single, registrations(all) - registrations(single)) : result(all);
}

/** Um registro, com a bula do paciente e a do profissional. */
export interface LeafletProduct {
  registration: string;
  name: string;
  company: string;
  leaflets: Leaflet[];
  /** Vazio quando a bula não diz a via */
  routes: Route[];
  hospital: boolean;
  /** Só parte das apresentações é restrita a hospitais (por exemplo, a ampola de um produto que também tem comprimido) */
  partlyHospital: boolean;
}

/** O nome do arquivo traz o código do conteúdo: texto novo é arquivo novo, e o que já foi lido não muda. */
const uses = new Map<string, LeafletUse>();
function useOf(l: Leaflet): LeafletUse {
  let use = uses.get(l.file);
  if (!use) {
    const text = readLeaflet(l);
    if (text === undefined) return { routes: [], hospital: false };
    uses.set(l.file, (use = leafletUse(text)));
  }
  return use;
}

export function leafletProducts(list: Leaflet[]): LeafletProduct[] {
  const groups = new Map<string, Leaflet[]>();
  for (const l of list) groups.set(l.registration, [...(groups.get(l.registration) ?? []), l]);
  return [...groups.values()].map(own => {
    let use = useOf(own[0]);
    for (const l of own.slice(1)) if (use.routes.length === 0) use = useOf(l);
    const prices = priceStore.getByRegistration(own[0].registration);
    return {
      registration: own[0].registration, name: own[0].name, company: own[0].company, leaflets: own,
      routes: ROUTES.filter(r => use.routes.includes(r)),
      // A CMED marca a restrição por apresentação. Sem preço na CMED, vale o que a bula do injetável diz.
      hospital: prices.length > 0 ? prices.every(p => p.hospitalOnly) : use.hospital && use.routes.join() === 'injetavel',
      partlyHospital: prices.some(p => p.hospitalOnly) && !prices.every(p => p.hospitalOnly),
    };
  });
}

interface Heading { key: string; numbered: boolean; rest: string }

const PREFIX = /^[\s#*•|_–-]*(?:(?:\d{1,2}|[IVX]{1,4})\s*[.)–-]+\s*|\d{1,2}\s+)?[*_]*/;
const HISTORY = /^[\s#*|_-]*(?:anexo b\b|hist[óo]rico d[eao]s? altera)/i;
/** Na bula do paciente, interações e eficácia não são seções: ficam dentro de "O que devo saber antes de usar". */
const NOT_IN_PATIENT = ['interacoes', 'eficacia'];

/** Títulos vêm em maiúsculas. A citação de um item no meio do texto, que a quebra de linha pode trazer para o começo, não conta. */
function headingOf(line: string, audience: Audience): Heading | undefined {
  const prefix = line.match(PREFIX)![0];
  const rest = line.slice(prefix.length);
  if (rest.length < 5 || rest.length > 200 || rest.slice(0, 14) !== rest.slice(0, 14).toUpperCase()) return undefined;
  const text = normalize(rest);
  for (const { key, titles } of SECTION_DEFS) {
    if (audience === 'paciente' && NOT_IN_PATIENT.includes(key)) continue;
    const title = titles.find(x => text.startsWith(x));
    if (!title) continue;
    const after = rest.slice(title.length);
    // "INTERAÇÕES MEDICAMENTOSAS). No entanto", "CONTRAINDICAÇÕES, 6. INTERAÇÕES", "POSOLOGIA E MODO DE USAR e 5. ADVERTÊNCIAS"
    if (/^[^a-zà-ÿ]*[),;”"]/.test(after.replace(/\([^)]*\)/g, '')) || /\be \d{1,2}\s?\./.test(after)) return undefined;
    return { key, numbered: /\d/.test(prefix), rest };
  }
  return undefined;
}

const tidy = (lines: string[]) => lines.map(l => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
/** Letras minúsculas depois do título: sobra de tabela ou lista de títulos quase não tem. */
const proseLength = (text: string) => (text.slice(text.indexOf('\n') + 1).match(/[a-zà-ÿ]/g) ?? []).length;
const fingerprint = (text: string) => normalize(text).replace(/[^a-z0-9]+/g, '');

export interface Section {
  texts: string[];
  /** Há trechos bem mais curtos com o mesmo título que ficaram de fora */
  skipped: boolean;
}

/**
 * Texto de cada seção. Um PDF com mais de uma bula (ex.: comprimido e
 * injetável) traz a seção mais de uma vez: ficam todos os trechos diferentes.
 * O histórico de alterações, no fim, só lista os títulos e é ignorado.
 */
export function splitSections(markdown: string, audience: Audience): Map<SectionKey, Section> {
  const lines = markdown.split(/\r?\n/);
  const headings = lines.map(l => headingOf(l, audience));
  // Se a seção tem título numerado, o mesmo título sem número é subtítulo ou item de lista.
  const numbered = new Set(headings.filter(h => h?.numbered).map(h => h!.key));
  const found = new Map<string, string[]>();
  let key = '';
  let current: string[] = [];
  let history = false;
  const close = () => {
    if (key && key !== 'fim') found.set(key, [...(found.get(key) ?? []), tidy(current)]);
    key = '';
    current = [];
  };
  lines.forEach((line, i) => {
    const h = headings[i];
    if (HISTORY.test(line)) {
      close();
      history = true;
    } else if (h?.key === 'fim') {
      close();
      history = false;
    } else if (!history && h && h.key !== key && (h.numbered || !numbered.has(h.key))) {
      close();
      key = h.key;
      current = [h.rest];
    } else current.push(line);
  });
  close();

  const result = new Map<SectionKey, Section>();
  for (const [k, all] of found) {
    const prose = all.filter(x => proseLength(x) >= 25);
    if (prose.length === 0) continue;
    const longest = Math.max(...prose.map(x => x.length));
    const kept = prose.filter(x => x.length >= longest / 5);
    result.set(k as SectionKey, {
      texts: [...new Map(kept.map(x => [fingerprint(x), x])).values()],
      skipped: kept.length < prose.length,
    });
  }
  return result;
}

/** O texto extraído, sem o cabeçalho e o aviso que o extrator põe no começo. Undefined se o arquivo não estiver lá. */
export function readLeaflet(l: Leaflet): string | undefined {
  const file = path.resolve(BULAS_DIR, l.file);
  if (!file.startsWith(path.resolve(BULAS_DIR) + path.sep)) return undefined;
  try {
    return fs.readFileSync(file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/^\s*> \*\*Aviso:\*\*.*\r?\n/, '');
  } catch {
    return undefined;
  }
}
