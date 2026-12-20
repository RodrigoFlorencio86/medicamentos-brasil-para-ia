import { z } from 'zod';
import { SERVER } from './config.js';
import { cannabisStore } from './data/cannabis-store.js';
import { cid10Store } from './data/cid10-store.js';
import { ROUTES, routeLabel, type Route } from './data/leaflet-routes.js';
import { AUDIENCES, leafletProducts, leaflets, readLeaflet, searchLeaflets, SECTIONS, sectionLabel, splitSections, type Audience, type Leaflet, type LeafletProduct } from './data/leaflets.js';
import { datasetStatus, waitForDataset, type DatasetKey } from './data/loader.js';
import { priceStore } from './data/price-store.js';
import { CMED_PAGE } from './sources/cmed.js';
import { medicationStore } from './data/store.js';
import { supplementsStore } from './data/supplements-store.js';
import { ICMS_RATES, type IcmsRate, type Medication, type MedicationPrice, type RateTable } from './data/types.js';
import { STUDY_CARD_URI } from './studies/card.js';
import { searchStudies, studies, STUDY_NOTICE, type Study } from './studies/store.js';
import { CrossError, crossTable, GROUPS, tables, type CrossResult } from './studies/table.js';
import { formatBRL, formatDateBR, formatMonthYear, normalize, truncate } from './utils/text.js';

const LOAD_TIMEOUT_MS = 20_000;

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

/** Texto para a IA e, nas ferramentas com tela, os dados que a tela desenha. */
type ToolOutput = string | { text: string; structured: Record<string, unknown> };

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  /** Bases consultadas: definem a espera pela carga e a linha de fonte da resposta */
  datasets: DatasetKey[];
  /** Endereço ui:// da tela que mostra o resultado no chat (MCP Apps) */
  ui?: string;
  run: (args: unknown) => ToolOutput;
}

/** Liga o schema ao handler: `run` recebe os argumentos já validados e tipados. */
function tool<S extends z.ZodObject>(
  def: Omit<ToolDef, 'input' | 'run'> & { input: S; run: (args: z.output<S>) => ToolOutput },
): ToolDef {
  return { ...def, run: args => def.run(def.input.parse(args ?? {})) };
}

const SOURCES: Record<DatasetKey, string> = {
  medications: 'Anvisa, dados abertos de medicamentos',
  prices: 'CMED/Anvisa, lista de preços ao consumidor',
  cannabis: 'Anvisa, produtos de cannabis',
  supplements: 'Anvisa, dados abertos de alimentos',
  cid10: 'DATASUS, CID-10 versão 2008',
};

function sourceLine(datasets: DatasetKey[]): string {
  if (datasets.length === 0) return '';
  const parts = datasets.map(key => {
    const { meta } = datasetStatus(key);
    return meta ? `${SOURCES[key]} (arquivo de ${formatDateBR(meta.dataDate)})` : SOURCES[key];
  });
  return `\n\n*Fonte: ${parts.join('; ')}, via GenSearch Me.*`;
}

// ------------------------------------------------------------
// Formatação
// ------------------------------------------------------------

const statusLabel = (m: Medication) =>
  ({ VALIDO: 'Ativo', VENCIDO: 'Inativo', CANCELADO: 'Cancelado', OUTROS: 'Situação não informada' })[m.registrationStatus];

const registration = (m: Medication) => m.registrationNumber || 'não informado na base';

/** "**3 de 120 genéricos**" deixa claro quando a lista foi cortada pelo limite. */
function countLabel(shown: number, total: number, noun: string): string {
  return shown < total ? `**${shown} de ${total} ${noun}:**` : `**${total} ${noun}:**`;
}

const numbered = (lines: string[], separator = '\n', skip = 0) => lines.map((l, i) => `${skip + i + 1}. ${l}`).join(separator);

/** Recorta uma página da lista e monta a resposta, com o aviso de como pedir os próximos itens. */
function page<T>(found: T[], limit: number, offset: number, noun: string, render: (shown: T[]) => string): string {
  const shown = found.slice(offset, offset + limit);
  if (shown.length === 0) return `Não há itens depois do ${found.length}: a lista tem ${found.length} ${noun}. Use um offset menor.`;
  const end = offset + shown.length;
  const label = offset === 0 ? countLabel(shown.length, found.length, noun) : `**Itens ${offset + 1} a ${end} de ${found.length} ${noun}:**`;
  const rest = found.length - end;
  return `${label}\n\n${render(shown)}${rest > 0 ? `\n\nFaltam ${rest}. Para ver os próximos, repita a consulta com offset ${end}.` : ''}`;
}

function rateList(table: RateTable): string {
  return ICMS_RATES.filter(r => table[r] !== undefined).map(r => `${r}%: ${formatBRL(table[r])}`).join(' | ');
}

function presentationLines(p: MedicationPrice, rate?: IcmsRate): string[] {
  const pick = (table: RateTable): RateTable => (rate ? { [rate]: table[rate] } : table);
  const pmc = rateList(pick(p.pmc));
  const pf = rateList(pick(p.pf));
  const lines = [`- **${p.presentation}**`];
  if (p.hospitalOnly) lines.push('  - Uso restrito a hospitais e clínicas: sem preço ao consumidor');
  else lines.push(`  - PMC (preço máximo ao consumidor) por ICMS: ${pmc || 'não publicado'}`);
  if (pf) lines.push(`  - PF (preço fábrica) por ICMS: ${pf}`);
  if (p.tarja) lines.push(`  - ${p.tarja}`);
  if (p.presentationCode.length === 13) lines.push(`  - Número da apresentação: ${p.presentationCode}`);
  if (p.eans.length > 0) lines.push(`  - Código de barras (EAN): ${p.eans.join(', ')}`);
  return lines;
}

// ------------------------------------------------------------
// Números de registro e códigos de barras
// ------------------------------------------------------------

/** A Anvisa informa quem é dono do registro; quem fabrica pode ser outra empresa. */
const HOLDER_NOTE =
  'A Anvisa informa a empresa titular do registro (a detentora). Quem fabrica pode ser outra empresa: isso está nos dizeres legais da bula e da embalagem.';
const MEDICATIONS_SEARCH = 'https://consultas.anvisa.gov.br/#/medicamentos/';

const pricesDate = () => {
  const { meta } = datasetStatus('prices');
  return meta ? ` de ${formatDateBR(meta.dataDate)}` : '';
};

/**
 * O que um número informado identifica. O registro tem 9 dígitos (produto) ou 13
 * (apresentação, como vem na embalagem); a base de registros da Anvisa só tem os 9.
 * A apresentação só é confirmada quando o número completo está na lista da CMED.
 */
interface CodeLookup {
  digits: string;
  kind: 'produto' | 'apresentacao' | 'ean' | 'invalido';
  med?: Medication;
  /** Linhas da lista da CMED com esse número completo ou esse código de barras */
  rows: MedicationPrice[];
}

function lookupCode(input: string): CodeLookup {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 9) return { digits, kind: 'produto', med: medicationStore.getByRegistration(digits), rows: [] };
  if (digits.length !== 13) return { digits, kind: 'invalido', rows: [] };
  const byPresentation = priceStore.getByPresentation(digits);
  if (byPresentation.length > 0) return { digits, kind: 'apresentacao', med: medicationStore.getByRegistration(digits), rows: byPresentation };
  const byEan = priceStore.getByEan(digits);
  if (byEan.length > 0) return { digits, kind: 'ean', med: medicationStore.getByRegistration(byEan[0].registrationNumber), rows: byEan };
  // Registro de medicamento começa com 1; código de barras do Brasil, com 789 ou 790.
  if (digits.startsWith('1')) return { digits, kind: 'apresentacao', med: medicationStore.getByRegistration(digits), rows: [] };
  return { digits, kind: 'ean', rows: [] };
}

const describeRow = (p: MedicationPrice) => `${p.productRaw} ${p.presentation}${p.eans.length ? `, código de barras ${p.eans.join(', ')}` : ''}`;

/** O que foi e o que não foi conferido, dito antes da ficha. */
function codeNotes(code: CodeLookup): string[] {
  const list = `lista de preços da CMED${pricesDate()}`;
  if (code.kind === 'apresentacao' && code.rows.length > 0) {
    return [`**Apresentação ${code.digits}:** consta na ${list}: ${code.rows.map(describeRow).join('; ')}. A lista confirma o preço publicado para esta apresentação, não que ela esteja à venda.`];
  }
  if (code.kind === 'apresentacao') {
    return [`**Conferido só o registro do produto** (os 9 primeiros dígitos, ${code.digits.slice(0, 9)}). Os 4 últimos (${code.digits.slice(9)}) identificam a apresentação e não foram confirmados: o número ${code.digits} não está na ${list}, e a base de registros da Anvisa não traz as apresentações. Confira a apresentação em ${MEDICATIONS_SEARCH}`];
  }
  if (code.kind === 'ean' && code.rows.length > 0) {
    const codes = [...new Set(code.rows.map(r => r.presentationCode))];
    return [codes.length === 1
      ? `**Código de barras ${code.digits}:** na ${list}, é da apresentação ${codes[0]} (${code.rows[0].productRaw} ${code.rows[0].presentation}).`
      : `**Código de barras ${code.digits}:** na ${list}, aparece em ${codes.length} apresentações diferentes: ${code.rows.map(r => `${r.presentationCode} (${r.productRaw} ${r.presentation})`).join('; ')}. Confirme com a embalagem qual é a certa.`];
  }
  return [];
}

function codeNotFound(input: string, code: CodeLookup): string {
  if (code.kind === 'invalido') {
    return `"${input}" tem ${code.digits.length} dígitos. O registro de medicamento tem 9 (produto) ou 13 (apresentação, como vem na embalagem), e o código de barras tem 13. Confira o número.`;
  }
  if (code.kind === 'ean') {
    return `O código de barras ${code.digits} não está na lista de preços da CMED${pricesDate()}. Isso não prova que o produto não existe: procure pelo nome ou pelo número de registro da embalagem.`;
  }
  return `Registro "${input}" não encontrado na base de medicamentos.\n\nConfira em ${MEDICATIONS_SEARCH}. Suplementos e produtos de cannabis têm ferramentas próprias.`;
}

/** Vários produtos atendem ao nome: lista e pede para a pessoa escolher, sem escolher por ela. */
function medicationChoice(query: string, found: Medication[]): string {
  const MAX = 15;
  const sorted = [...found].sort((a, b) => Number(b.registrationStatus === 'VALIDO') - Number(a.registrationStatus === 'VALIDO'));
  const active = found.filter(m => m.registrationStatus === 'VALIDO').length;
  return [
    `## "${query}": é preciso escolher o produto`,
    `Há **${found.length} registros** que atendem a esta busca (${active} ativos). Cada um tem titular, apresentações e preços próprios, por isso nenhuma ficha foi mostrada ainda.`,
    numbered(sorted.slice(0, MAX).map(m => `${m.nameRaw} (${m.manufacturerRaw}), registro ${registration(m)}: ${statusLabel(m)}`)),
    ...(found.length > MAX ? [`E mais ${found.length - MAX}. Para ver todos, use \`search_medications\`.`] : []),
    '**Antes de continuar, pergunte à pessoa qual é o produto dela:** a marca, a empresa ou o número de registro que está na embalagem. Não escolha por ela. Depois repita a consulta com `registration_number`.',
  ].join('\n\n');
}

// ------------------------------------------------------------
// Bulas
// ------------------------------------------------------------

/** Vai no começo e no fim: numa seção longa, quem lê o fim já não vê o começo. */
const LEAFLET_SAFETY =
  '**Aviso de segurança:** os trechos mostrados aqui não substituem a leitura da bula original nem a consulta com um médico. Não comece, pare nem mude um tratamento com base neles.';
const LEAFLET_NOTICE =
  'O texto foi extraído automaticamente do PDF com o Microsoft MarkItDown e pode ter erros, tabelas desalinhadas ou trechos faltando. Consulte sempre o arquivo original da bula.';
const LEAFLET_CHARS = 12_000;

const bularioUrl = (field: 'nomeProduto' | 'numeroRegistro', value: string) =>
  `https://consultas.anvisa.gov.br/#/bulario/q/?${field}=${encodeURIComponent(value)}`;
/** "2026-11-25" ou "2026-11-25T10:00:00" em data brasileira, sem passar por fuso */
const dayBR = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : iso);

/** Origem, aviso e endereço oficial: vão em toda resposta que sai do texto de uma bula. */
const leafletOrigin = (l: Leaflet) => [
  `**Segundo extração em Markdown da bula do ${l.audience} de ${l.name}** (${l.company ? `${l.company}, ` : ''}registro ${l.registration}, ${l.publishedAt ? `publicada em ${dayBR(l.publishedAt)}` : 'data de publicação não informada'}).`,
  `> ${LEAFLET_SAFETY}\n>\n> ${LEAFLET_NOTICE}${l.complete ? '' : ' Neste arquivo a extração trouxe pouco texto: ele pode estar incompleto.'}\n>\n> Bula original, no Bulário da Anvisa: ${bularioUrl('numeroRegistro', l.registration)}`,
].join('\n\n');
const leafletSource = (l: Leaflet) => `*Fonte: Bulário da Anvisa, texto extraído em ${dayBR(l.extractedAt) || 'data não informada'}, via GenSearch Me.*`;

const HOSPITAL = 'de uso restrito a hospitais e serviços de saúde';
const shortRoute = (route: Route) => routeLabel(route).replace(/ \(.*/, '').toLowerCase();
const productLabel = (p: LeafletProduct) =>
  `${p.name} (${p.company || 'empresa não informada'}, registro ${p.registration}): ${p.routes.map(shortRoute).join(' e ') || 'via de uso não identificada'}${p.hospital ? `, ${HOSPITAL}` : p.partlyHospital ? ', com apresentações restritas a hospitais' : ''}`;
const LIST_MAX = 12;
const LABS_MAX = 30;

/**
 * Vários produtos atendem ao pedido: conta, separa por via de uso e pede mais detalhes.
 * Nenhum trecho de bula sai aqui. Escolher uma por conta própria já trouxe injetável de hospital a quem perguntou de comprimido.
 */
function leafletChoice(query: string, products: LeafletProduct[], combinations: number, unmatched: string): string {
  const all = products.flatMap(p => p.leaflets);
  const count = (audience: Audience) => all.filter(l => l.audience === audience).length;
  const route = (list: LeafletProduct[], label: string) => {
    if (list.length === 0) return [];
    const hospital = list.filter(p => p.hospital).length;
    return [`- ${label}: **${list.length}**${hospital === 0 ? '' : hospital === list.length ? `, ${HOSPITAL}` : `, sendo ${hospital} ${HOSPITAL}`}`];
  };
  const routes = [
    ...ROUTES.flatMap(r => route(products.filter(p => p.routes.includes(r)), routeLabel(r))),
    ...route(products.filter(p => p.routes.length === 0), 'Via de uso não identificada na bula'),
  ];
  const several = products.some(p => p.routes.length > 1);
  const labs = [...new Set(products.map(p => p.company).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return [
    `## Bulas para "${query}": é preciso escolher o produto`,
    ...(unmatched ? [unmatched] : []),
    `Há **${products.length} produtos** com bula para esta busca: ${count('paciente')} do paciente e ${count('profissional')} do profissional de saúde. O texto muda de um produto para outro, por isso nenhuma bula foi mostrada ainda.`,
    `**Por via de uso:**\n${routes.join('\n')}${several ? '\n\nUm produto com mais de uma via conta em cada uma.' : ''}`,
    products.length <= LIST_MAX
      ? `**Produtos:**\n${products.map(p => `- ${productLabel(p)}`).join('\n')}`
      : `**Laboratórios:** ${labs.slice(0, LABS_MAX).join('; ')}${labs.length > LABS_MAX ? `; e mais ${labs.length - LABS_MAX}` : ''}`,
    ...(combinations > 0 ? [`Há também ${combinations === 1 ? 'uma associação' : `${combinations} associações`} com outros princípios ativos, com bula própria. Para ${combinations === 1 ? 'ela' : 'uma delas'}, busque pelos nomes juntos ou pela marca.`] : []),
    '**Antes de continuar, pergunte à pessoa qual é o produto dela:** a marca ou o laboratório, a via de uso ou o número de registro que está na embalagem. Não escolha por ela. '
      + 'Depois repita a consulta com `medication_name` (marca ou registro), `manufacturer` ou `route`. '
      + 'Se a pessoa não souber o laboratório, pergunte a via de uso e repita com `route` e `example: true`.',
    `Bulas oficiais, no Bulário da Anvisa: ${bularioUrl('nomeProduto', query)}\n\nA leitura da bula não substitui a consulta com um médico.`,
    '*Fonte: Bulário da Anvisa e CMED, via GenSearch Me.*',
  ].join('\n\n');
}

/** Corta no fim de uma linha e diz como pedir o resto: um trecho cortado sem aviso pareceria completo. */
function leafletPage(full: string, offset: number): string {
  if (offset >= full.length) return `Não há texto depois do caractere ${full.length}. Use um offset menor.`;
  let end = Math.min(full.length, offset + LEAFLET_CHARS);
  if (end < full.length) end = Math.max(full.lastIndexOf('\n', end), offset + LEAFLET_CHARS / 2);
  const rest = full.length - end;
  return full.slice(offset, end).trim()
    + (rest > 0 ? `\n\n**Seção incompleta nesta resposta:** faltam ${rest.toLocaleString('pt-BR')} caracteres. Para continuar, repita a consulta com offset ${end}.` : '');
}

const formatPercent = (value: number) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

const studySource = (s: Study) => `*Fonte: GenSearch Me${s.url ? `, ${s.url}` : ''}. Licença CC BY-NC 4.0: cite com o crédito.*`;

const studyHeading = (s: Study) =>
  `**${s.title}** (coleta de ${s.collectedAt.split('-').reverse().join('/')})\n   - Código: \`${s.id}\``;

function studyText(s: Study): string {
  const { answers, models, questions, repetitions } = s.base;
  return [
    `## ${s.title}`,
    s.summary,
    `**Como foi medido:** coleta de ${s.collectedAt.split('-').reverse().join('/')}, ${questions} perguntas, ${models} modelos de IA, ${repetitions} ${repetitions === 1 ? 'repetição' : 'repetições'}, ${answers.toLocaleString('pt-BR')} respostas.`,
    `**Resultados**\n\n${s.highlights.map(h => `- **${formatPercent(h.percent)}** ${h.label} (${h.base})`).join('\n')}`,
    ...s.charts.map(c => `**${c.title}**\n\n${c.bars.map(b => `- ${b.label}: ${formatPercent(b.percent)} (${b.count})`).join('\n')}\n\nBase: ${c.base}`),
    `**Limites:** ${s.limits.join(' ')} ${STUDY_NOTICE}`,
    ...(tables.has(s.id) ? ['Este estudo aceita cruzamentos por provedor, modelo e pergunta: `compare_ai_answer_study`.'] : []),
    studySource(s),
  ].join('\n\n');
}

/** Tabela em texto e, para o cartão, um gráfico por nome. */
function crossOutput(s: Study, result: CrossResult, by: string, limit: number): ToolOutput {
  const filters = result.filters.join(', ');
  const CARD_BARS = 10;
  const share = (count: number, total: number) => Math.round((1000 * count) / total) / 10;
  const count = (n: number, total: number) => `${n.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}`;
  const shown = result.groups.slice(0, limit);
  const row = (label: string, g: { total: number; counts: number[] }) =>
    `| ${label} | ${g.total.toLocaleString('pt-BR')} | ${g.counts.map(c => `${formatPercent(share(c, g.total))} (${c})`).join(' | ')} |`;
  const method = 'Entram só as perguntas que não citam marca. Uma resposta pode citar vários nomes.';
  const small = result.groups.some(g => g.total < 30) ? ' Com menos de 30 respostas, o percentual é só uma indicação.' : '';
  const body = [
    `## ${s.title}: por ${by}`,
    `${filters}. Coleta de ${s.collectedAt.split('-').reverse().join('/')}.`,
    [
      `| ${by[0].toUpperCase()}${by.slice(1)} | Respostas | ${result.columns.join(' | ')} |`,
      `|---|---|${'---|'.repeat(result.columns.length)}`,
      ...shown.map(g => row(g.label, g)),
      row('**Total**', result.total),
    ].join('\n'),
    `${shown.length < result.groups.length ? `Mostrando ${shown.length} de ${result.groups.length} linhas. ` : ''}${method}${small} ${STUDY_NOTICE}`,
    studySource(s),
  ].join('\n\n');
  return {
    text: body,
    structured: {
      ...s,
      summary: `Respostas que citam cada nome, por ${by}. ${filters}.`,
      base: { ...s.base, answers: result.total.total, models: result.models },
      highlights: [],
      charts: result.columns.map((name, i) => ({
        tab: name,
        title: `${name}, por ${by}`,
        base: `${result.groups.length > CARD_BARS ? `Os ${CARD_BARS} maiores de ${result.groups.length}. ` : ''}${method}${small}`,
        bars: [...result.groups]
          .sort((a, b) => (by === GROUPS.question ? 0 : b.counts[i] / b.total - a.counts[i] / a.total))
          .slice(0, CARD_BARS)
          .map(g => ({ label: g.label.replace(/^T\d+_Q\d+: /, ''), percent: share(g.counts[i], g.total), count: count(g.counts[i], g.total) })),
      })),
      notice: STUDY_NOTICE,
      source: 'GenSearch Me',
    },
  };
}

const limit = (max: number, def: number) =>
  z.number().int().min(1).max(max).default(def).describe('Quantidade máxima de itens na resposta');
const offset = z.number().int().min(0).default(0).describe('Quantos itens pular. Para ver a página seguinte, use o valor indicado no fim da resposta');
const text = (description: string) => z.string().trim().min(2).max(200).describe(description);

// ------------------------------------------------------------
// Ferramentas
// ------------------------------------------------------------

export const TOOLS: ToolDef[] = [
  tool({
    name: 'search_medications',
    title: 'Buscar medicamentos',
    description:
      'Busca medicamentos registrados na Anvisa por nome comercial ou princípio ativo. Retorna nome, empresa titular do registro, categoria regulatória, princípio ativo, número e situação do registro. A base não informa indicação: não busque por doença.',
    input: z.object({
      query: text('Nome do medicamento ou princípio ativo'),
      type: z.enum(['GENERICO', 'SIMILAR', 'NOVO', 'BIOLOGICO', 'FITOTERAPICO', 'OTHER']).optional().describe('Categoria regulatória'),
      manufacturer: text('Nome, ou parte do nome, da empresa titular do registro').optional(),
      active_only: z.boolean().default(false).describe('Só registros ativos'),
      limit: limit(100, 10),
      offset,
    }),
    datasets: ['medications'],
    run({ query, type, manufacturer, active_only, limit, offset }) {
      const mfn = manufacturer && normalize(manufacturer);
      const found = medicationStore.search(query, Infinity).filter(m =>
        (!type || m.category === type)
        && (!mfn || m.manufacturer.includes(mfn))
        && (!active_only || m.registrationStatus === 'VALIDO'));
      if (found.length === 0) return `Nenhum medicamento encontrado para "${query}".`;
      return page(found, limit, offset, `resultado(s) para "${query}"`, shown => numbered(shown.map(m =>
        `**${m.nameRaw}**\n   - Titular do registro: ${m.manufacturerRaw}\n   - Categoria: ${m.categoryRaw || 'N/D'}\n   - Princípio(s) ativo(s): ${m.activeIngredientsRaw || 'N/D'}\n   - Registro: ${registration(m)} (${statusLabel(m)})`,
      ), '\n\n', offset));
    },
  }),

  tool({
    name: 'check_medication_list',
    title: 'Conferir lista de medicamentos',
    description:
      'Confere de uma vez até 50 nomes comerciais, princípios ativos, números de registro (9 ou 13 dígitos) ou códigos de barras na base de medicamentos da Anvisa. Para cada um, mostra quantos registros ativos e inativos existem, os princípios ativos e as empresas titulares com registro ativo. Num número de 13 dígitos, diz se a apresentação foi confirmada ou se só o registro do produto foi conferido. Use para cruzar uma lista em vez de buscar nome por nome.',
    input: z.object({
      items: z.array(text('Nome comercial, princípio ativo, número de registro ou código de barras')).min(1).max(50).describe('Lista a conferir'),
    }),
    datasets: ['medications', 'prices'],
    run({ items }) {
      const cell = (names: string[]) => {
        const unique = [...new Set(names.filter(Boolean))];
        return unique.length === 0 ? '-' : unique.slice(0, 3).join('; ').replaceAll('|', '/') + (unique.length > 3 ? ` e mais ${unique.length - 3}` : '');
      };
      const missing: string[] = [];
      let partial = false;
      const byCode = (item: string) => {
        const code = lookupCode(item);
        if (code.kind === 'invalido') return { by: '', found: [] as Medication[] };
        const confirmed = code.rows.length > 0;
        partial ||= code.kind === 'apresentacao' && !confirmed;
        const by = { produto: 'registro do produto', apresentacao: confirmed ? 'apresentação, na CMED' : 'registro do produto; apresentação não confirmada', ean: 'código de barras, na CMED', invalido: '' }[code.kind];
        return { by, found: code.med ? [code.med] : [] };
      };
      const rows = [...new Map(items.map(i => [normalize(i), i])).values()].flatMap(item => {
        const { by, found } = /^[\d.\-/\s]+$/.test(item) && item.replace(/\D/g, '').length >= 9 ? byCode(item) : medicationStore.match(item);
        if (found.length === 0) { missing.push(item); return []; }
        const active = found.filter(m => m.registrationStatus === 'VALIDO');
        const shown = active.length > 0 ? active : found;
        return [`| ${item.replaceAll('|', '/')} | ${by} | ${active.length} | ${found.length - active.length} | ${cell(shown.map(m => truncate(m.activeIngredientsRaw, 80)))} | ${cell(active.map(m => m.manufacturerRaw))} |`];
      });
      return [
        `**${rows.length} de ${rows.length + missing.length} item(ns) encontrados na base da Anvisa:**`,
        ...(rows.length > 0
          ? ['| Item | Achado em | Registros ativos | Inativos | Princípios ativos | Titulares com registro ativo |\n|---|---|---|---|---|---|\n' + rows.join('\n')]
          : []),
        ...(missing.length > 0 ? [`**Sem resultado com essa grafia:** ${missing.join(', ')}. Isso não prova que o produto não existe: confira a grafia, ou se ele é suplemento, cosmético ou produto para a saúde.`] : []),
        'O nome precisa aparecer inteiro no produto ou no princípio ativo, então a contagem inclui versões e associações.',
        ...(partial ? [`"Apresentação não confirmada": o número de 13 dígitos não está na lista de preços da CMED${pricesDate()}, então só o registro do produto (os 9 primeiros dígitos) foi conferido.`] : []),
        HOLDER_NOTE,
      ].join('\n\n');
    },
  }),

  tool({
    name: 'get_medication_details',
    title: 'Ver ficha do medicamento',
    description:
      'Retorna a ficha de um medicamento na Anvisa: empresa titular do registro, CNPJ, princípios ativos, classe terapêutica, situação e vencimento do registro, com os preços da CMED quando existirem. '
      + 'Informe o número de registro (9 ou 13 dígitos) ou o código de barras para uma busca exata. Quando vários produtos atendem ao nome, lista os registros e não mostra ficha: pergunte à pessoa qual é o dela e não escolha por conta própria.',
    input: z.object({
      name: text('Nome do medicamento').optional(),
      registration_number: text('Número de registro na Anvisa, com 9 ou 13 dígitos, ou código de barras da embalagem').optional(),
    }),
    datasets: ['medications', 'prices'],
    run({ name, registration_number }) {
      if (!name && !registration_number) return 'Informe name ou registration_number.';
      const notes: string[] = [];
      let med: Medication | undefined;
      let others = 0;
      if (registration_number) {
        const code = lookupCode(registration_number);
        med = code.med;
        if (!med) return codeNotFound(registration_number, code);
        notes.push(...codeNotes(code));
      } else {
        const all = medicationStore.search(name!, Infinity);
        if (all.length === 0) return `Medicamento "${name}" não encontrado na base da Anvisa.`;
        const exact = all.filter(m => m.name === normalize(name!));
        const pool = exact.length > 0 ? exact : all;
        const active = pool.filter(m => m.registrationStatus === 'VALIDO');
        if (pool.length === 1) med = pool[0];
        else if (exact.length > 0 && active.length === 1) {
          med = active[0];
          others = pool.length - 1;
        } else return medicationChoice(name!, pool);
      }

      const lines = [
        `## ${med.nameRaw}`,
        '',
        ...notes.flatMap(n => [n, '']),
        `- **Titular do registro:** ${med.manufacturerRaw || 'N/D'}`,
        `- **CNPJ:** ${med.manufacturerCnpj || 'N/D'}`,
        `- **Categoria:** ${med.categoryRaw || 'N/D'}`,
        `- **Princípio(s) ativo(s):** ${med.activeIngredientsRaw || 'N/D'}`,
        `- **Classe terapêutica:** ${med.therapeuticClass || 'N/D'}`,
        `- **Registro do produto:** ${registration(med)}`,
        `- **Situação:** ${statusLabel(med)}`,
        `- **Vencimento do registro:** ${formatMonthYear(med.registrationExpiry)}`,
        `- **Processo:** ${med.processNumber || 'N/D'}`,
      ];
      if (others > 0) lines.push('', `Há também ${others} registro(s) inativo(s) com o mesmo nome. Use \`search_medications\` para ver todos.`);
      const prices = med.registrationNumber ? priceStore.getByRegistration(med.registrationNumber) : [];
      lines.push('', `### Preços na lista da CMED${pricesDate()}`);
      if (prices.length === 0) lines.push('Sem preço na lista da CMED para este registro. Isso não quer dizer que o produto saiu do mercado.');
      else {
        for (const p of prices.slice(0, 5)) lines.push(...presentationLines(p));
        if (prices.length > 5) lines.push(`- *... e mais ${prices.length - 5} apresentação(ões). Use \`check_price\` para filtrar.*`);
      }
      lines.push('', HOLDER_NOTE);
      return lines.join('\n');
    },
  }),

  tool({
    name: 'get_bula',
    title: 'Consultar a bula de um medicamento',
    description:
      'Traz uma seção da bula (interações, contraindicações, reações adversas, como usar etc.) em texto extraído do PDF da Anvisa, e o endereço da bula original. '
      + 'Quando vários produtos atendem ao nome (por exemplo, um princípio ativo), mostra quantos são, por via de uso, e nenhum texto: nesse caso, pergunte à pessoa qual é o dela e não escolha por conta própria. '
      + 'Sem "section", mostra quais seções estão disponíveis. Ao responder, diga que a informação vem da extração em Markdown da bula, com nome, registro e data, '
      + 'e repita sempre o aviso de segurança: os trechos não substituem a leitura da bula original nem a consulta com um médico. Não use o texto para recomendar tratamento nem dose.',
    input: z.object({
      medication_name: text('Nome comercial, princípio ativo ou número de registro na Anvisa. Para uma bula exata, use o registro'),
      section: z.enum(SECTIONS).optional().describe('Seção da bula. As interações medicamentosas são mais completas na bula do profissional'),
      manufacturer: text('Laboratório, como a pessoa informou ou como está na embalagem').optional(),
      route: z.enum(ROUTES).optional().describe('Via de uso que a pessoa informou. Não deduza: pergunte'),
      example: z.boolean().default(false).describe('Use true só quando a pessoa já disse que não sabe qual é o produto: traz a bula de um deles, marcada como exemplo'),
      audience: z.enum(AUDIENCES).optional().describe('Bula do paciente ou do profissional. Padrão: paciente; em interações e eficácia, profissional'),
      offset: z.number().int().min(0).default(0).describe('Para continuar uma seção longa: o offset indicado na resposta anterior'),
    }),
    datasets: [],
    run({ medication_name, section, manufacturer, route, example, audience, offset }) {
      const official = `As bulas do paciente e do profissional estão no Bulário Eletrônico da Anvisa:\n\n${bularioUrl('nomeProduto', medication_name)}\n\nA leitura da bula não substitui a consulta com um médico.`;
      const head = `## Bula: ${medication_name}`;
      if (leaflets().length === 0) return `${head}\n\n${official}\n\nO texto das bulas ainda não está disponível nesta ferramenta: abra o endereço para consultar.`;
      const { found, combinations } = searchLeaflets(medication_name);
      if (found.length === 0) return `${head}\n\nNão há texto extraído de bula para "${medication_name}". Isso não quer dizer que a bula não exista.\n\n${official}`;

      const all = leafletProducts(found);
      const lab = normalize(manufacturer ?? '').split(/[^a-z0-9]+/).filter(Boolean);
      const products = all.filter(p => (!route || p.routes.includes(route)) && lab.every(w => normalize(p.company).split(/[^a-z0-9]+/).includes(w)));
      if (products.length === 0) {
        const filter = [manufacturer && `do laboratório "${manufacturer}"`, route && `com a via "${shortRoute(route)}"`].filter(Boolean).join(' e ');
        return leafletChoice(medication_name, all, combinations, `**Nenhum produto ${filter} foi encontrado para esta busca.** O nome na embalagem pode ser diferente do da empresa dona do registro: na dúvida, use o número de registro. Veja abaixo o que existe.`);
      }

      const wanted: Audience = audience ?? (section === 'interacoes' || section === 'eficacia' ? 'profissional' : 'paciente');
      const pick = (list: Leaflet[]) => list.find(l => l.audience === wanted) ?? list[0];
      const notes: string[] = [];
      let product = products[0];
      if (products.length > 1) {
        // Exemplo: nunca um produto de hospital sem que a pessoa tenha dito que é injetável, nem quando ainda há mais de uma via possível.
        const eligible = products.filter(p => route === 'injetavel' || !p.hospital);
        const oneRoute = route !== undefined || (eligible.length > 0 && new Set(eligible.map(p => p.routes.join())).size === 1 && eligible[0].routes.length === 1);
        // Há arquivos sem nenhuma seção reconhecível (PDF escaneado, carta no lugar da bula): passa para o próximo.
        // Primeiro, quem só tem a via pedida e o nome pedido.
        const named = (p: LeafletProduct) => Number(p.routes.length === 1 && !p.partlyHospital) * 2 + Number(normalize(p.name).includes(normalize(medication_name)));
        const readable = example && oneRoute
          ? eligible.sort((a, b) => named(b) - named(a)).slice(0, 10).find(p => { const l = pick(p.leaflets); return l.audience === wanted && splitSections(readLeaflet(l) ?? '', l.audience).size > 0; })
          : undefined;
        if (!readable) {
          const why = !example ? '' : oneRoute ? '**Não há um exemplo que possa ser mostrado.** É preciso dizer qual é o produto.' : '**Para mostrar um exemplo, falta a via de uso.**';
          return leafletChoice(medication_name, products, combinations, why);
        }
        product = readable;
        notes.push(`**Esta bula é só um exemplo.** Ela é de um dos ${products.length} produtos que atendem à busca, e a do produto da pessoa pode ser diferente. Para a bula certa, use o laboratório ou o registro que está na embalagem.`);
      }
      if (products.length === 1 && all.length > 1) {
        notes.push(`**Confira com a pessoa se é este o produto.** De ${all.length} produtos desta busca, é o único que atende ao que foi informado.`);
      }
      const chosen = pick(product.leaflets);
      if (product.hospital) notes.push(`**Atenção:** este produto é ${HOSPITAL}${product.routes.length ? ` (${product.routes.map(shortRoute).join(' e ')})` : ''}.`);
      else if (product.routes.length) notes.push(`**Via de uso:** ${product.routes.map(shortRoute).join(' e ')}.${product.partlyHospital ? ' Parte das apresentações deste produto é restrita a hospitais e serviços de saúde.' : ''}`);
      const markdown = readLeaflet(chosen);
      if (markdown === undefined) return `${head}\n\nO texto desta bula não está disponível agora.\n\n${official}`;
      const sections = splitSections(markdown, chosen.audience);
      const available = [...sections.keys()].map(k => `- ${sectionLabel(k)}: \`${k}\``).join('\n');
      if (chosen.audience !== wanted) notes.push(`Não há texto da bula do ${wanted} para esta busca: esta é a do ${chosen.audience}.`);

      const answer = (title: string, body: string) =>
        [`## ${title}: ${chosen.name}`, leafletOrigin(chosen), ...notes, body].join('\n\n') + `\n\n> ${LEAFLET_SAFETY}\n\n${leafletSource(chosen)}`;
      if (!section) return answer('Bula', available ? `**Seções que podem ser consultadas:**\n${available}` : 'Não foi possível separar as seções deste arquivo. Consulte a bula original.');

      let key = section;
      if (chosen.audience === 'paciente' && (section === 'interacoes' || section === 'eficacia')) {
        key = 'advertencias';
        notes.push(`A bula do paciente não tem uma seção de ${sectionLabel(section).toLowerCase()}. O texto abaixo é o de "O que devo saber antes de usar este medicamento?", onde a bula trata dos cuidados e das interações.`);
      }
      const content = sections.get(key);
      if (!content) return answer(sectionLabel(section), `Esta seção não foi localizada no texto extraído. Isso não quer dizer que a bula não trate do assunto: consulte o original.${available ? `\n\n**Seções localizadas:**\n${available}` : ''}`);
      const { texts, skipped } = content;
      if (texts.length > 1) notes.push(`O arquivo repete esta seção em ${texts.length} versões, em geral uma para cada apresentação do medicamento. Veja qual corresponde à sua.`);
      if (skipped) notes.push('O arquivo tem outros trechos, mais curtos, com o mesmo título, que não aparecem aqui.');
      const full = texts.length === 1 ? texts[0] : texts.map((t, i) => `**Versão ${i + 1} de ${texts.length}**\n\n${t}`).join('\n\n');
      return answer(sectionLabel(section), leafletPage(full, offset));
    },
  }),

  tool({
    name: 'list_manufacturers',
    title: 'Listar empresas com registro de medicamentos',
    description: 'Lista, em ordem alfabética, as empresas titulares (detentoras) de registro de medicamentos na Anvisa, com a contagem de produtos. A titular nem sempre é quem fabrica.',
    input: z.object({
      filter: text('Parte do nome da empresa').optional(),
      active_only: z.boolean().default(true).describe('Só empresas com registro ativo'),
      limit: limit(500, 50),
      offset,
    }),
    datasets: ['medications'],
    run({ filter, active_only, limit, offset }) {
      const wanted = filter && normalize(filter);
      const found = medicationStore.listManufacturers(active_only).filter(m => !wanted || m.name.includes(wanted));
      if (found.length === 0) return 'Nenhuma empresa encontrada.';
      return page(found, limit, offset, 'empresa(s) titular(es) de registro de medicamentos', shown => numbered(shown.map(m =>
        `**${m.nameRaw}**: ${m.medicationCount} produto(s), ${m.activeCount} ativo(s)`), '\n', offset));
    },
  }),

  tool({
    name: 'get_manufacturer_medications',
    title: 'Listar medicamentos de uma empresa',
    description: 'Lista os medicamentos cujo registro na Anvisa pertence a uma empresa (a titular, que nem sempre é quem fabrica), com categoria e situação do registro. Os ativos vêm primeiro. Um nome pode corresponder a mais de uma razão social: elas aparecem em cada linha.',
    input: z.object({
      manufacturer_name: text('Nome da empresa ou do laboratório'),
      active_only: z.boolean().default(false).describe('Só registros ativos'),
      limit: limit(100, 20),
      offset,
    }),
    datasets: ['medications'],
    run({ manufacturer_name, active_only, limit, offset }) {
      const found = medicationStore.getByManufacturer(manufacturer_name).filter(m => !active_only || m.registrationStatus === 'VALIDO');
      if (found.length === 0) return `Nenhum medicamento encontrado para a empresa "${manufacturer_name}".`;
      return page(found, limit, offset, `medicamento(s) para "${manufacturer_name}"`, shown => numbered(shown.map(m =>
        `**${m.nameRaw}** (${m.categoryRaw || 'N/D'}), ${m.manufacturerRaw}, registro ${registration(m)}: ${statusLabel(m)}`), '\n', offset));
    },
  }),

  tool({
    name: 'list_generic_medications',
    title: 'Listar genéricos',
    description: 'Lista os medicamentos genéricos registrados na Anvisa, com filtro opcional por princípio ativo. Os ativos vêm primeiro.',
    input: z.object({
      active_ingredient: text('Princípio ativo, por exemplo metformina').optional(),
      active_only: z.boolean().default(false).describe('Só registros ativos'),
      limit: limit(100, 20),
      offset,
    }),
    datasets: ['medications'],
    run({ active_ingredient, active_only, limit, offset }) {
      const found = medicationStore.listGenerics(active_ingredient).filter(m => !active_only || m.registrationStatus === 'VALIDO');
      if (found.length === 0) return `Nenhum genérico encontrado${active_ingredient ? ` com "${active_ingredient}"` : ''}.`;
      return page(found, limit, offset, `genérico(s)${active_ingredient ? ` com "${active_ingredient}"` : ''}`, shown => numbered(shown.map(m =>
        `**${m.nameRaw}**, ${m.manufacturerRaw}: ${m.activeIngredientsRaw || 'N/D'}, registro ${registration(m)} (${statusLabel(m)})`), '\n', offset));
    },
  }),

  tool({
    name: 'search_by_active_ingredient',
    title: 'Buscar por princípio ativo',
    description: 'Lista os medicamentos registrados na Anvisa que contêm um princípio ativo, agrupados por categoria regulatória.',
    input: z.object({
      ingredient_name: text('Princípio ativo, por exemplo semaglutida'),
      type: z.enum(['GENERICO', 'SIMILAR', 'NOVO', 'BIOLOGICO', 'ALL']).default('ALL').describe('Categoria regulatória'),
      active_only: z.boolean().default(true).describe('Só registros ativos'),
      limit: limit(100, 20),
      offset,
    }),
    datasets: ['medications'],
    run({ ingredient_name, type, active_only, limit, offset }) {
      const found = medicationStore.searchByIngredient(ingredient_name)
        .filter(m => (type === 'ALL' || m.category === type) && (!active_only || m.registrationStatus === 'VALIDO'));
      if (found.length === 0) return `Nenhum medicamento encontrado com o princípio ativo "${ingredient_name}".`;
      return page(found, limit, offset, `medicamento(s) com "${ingredient_name}"`, shown => {
        const groups = new Map<string, Medication[]>();
        for (const m of shown) {
          const key = m.categoryRaw || 'Categoria não informada';
          groups.set(key, [...(groups.get(key) ?? []), m]);
        }
        return [...groups].map(([category, items]) =>
          `**${category}**\n${numbered(items.map(m => `${m.nameRaw} (${m.manufacturerRaw}), registro ${registration(m)}: ${statusLabel(m)}`))}`).join('\n\n');
      });
    },
  }),

  tool({
    name: 'check_price',
    title: 'Consultar preço máximo (CMED)',
    description:
      'Consulta os preços máximos legais da CMED por apresentação: PMC (preço máximo ao consumidor) e PF (preço fábrica), por alíquota de ICMS. A alíquota depende do estado e do produto, e a tabela não faz essa ligação: se a pessoa citar o estado, mostre a faixa e diga que a alíquota precisa ser confirmada. A lista diz o preço máximo publicado, não se o produto está à venda.',
    input: z.object({
      medication_name: text('Nome do medicamento ou substância, sem a dose'),
      presentation: text('Filtro pela apresentação, por exemplo "500 MG"').optional(),
      icms_rate: z.enum(ICMS_RATES).optional().describe('Mostra só esta alíquota de ICMS, em %'),
      limit: limit(20, 5),
      offset,
    }),
    datasets: ['prices'],
    run({ medication_name, presentation, icms_rate, limit, offset }) {
      const found = priceStore.search(medication_name, presentation);
      if (found.length === 0) {
        return `Nenhum preço da CMED encontrado para "${medication_name}"${presentation ? ` com a apresentação "${presentation}"` : ''}.`;
      }
      const list = page(found, limit, offset, `produto(s) com preço para "${medication_name}"`, shown => shown.map(g => {
        const extra = g.presentations.length - 6;
        return [
          `### ${g.product} (${g.laboratory})`,
          `${g.substance} | ${g.category} | registro ${g.registrationNumber}`,
          ...g.presentations.slice(0, 6).flatMap(p => presentationLines(p, icms_rate)),
          ...(extra > 0 ? [`- *... e mais ${extra} apresentação(ões). Filtre com \`presentation\`.*`] : []),
        ].join('\n');
      }).join('\n\n'));
      return `${list}\n\nO PMC é o teto legal: a farmácia pode vender por menos. A alíquota de ICMS varia por estado e por produto.`;
    },
  }),

  tool({
    name: 'check_anvisa_registration',
    title: 'Verificar registro na Anvisa',
    description:
      'Verifica pelo número de registro se um medicamento está ativo ou inativo na base da Anvisa, com produto, empresa titular e vencimento. '
      + 'Aceita o registro do produto (9 dígitos), o da apresentação (13 dígitos, como vem na embalagem) e o código de barras. A base de registros só tem os 9 dígitos do produto: '
      + 'a apresentação só é confirmada quando o número completo está na lista de preços da CMED, e a resposta diz o que foi e o que não foi conferido. Repita isso para a pessoa.',
    input: z.object({ registration_number: z.string().trim().min(5).max(50).describe('Número de registro (9 ou 13 dígitos, com ou sem pontos) ou código de barras') }),
    datasets: ['medications', 'prices'],
    run({ registration_number }) {
      const code = lookupCode(registration_number);
      const med = code.med;
      if (!med) return codeNotFound(registration_number, code);
      const expired = med.registrationExpiry && med.registrationExpiry < new Date() && med.registrationStatus === 'VALIDO';
      return [
        `## Registro do produto ${med.registrationNumber}: ${statusLabel(med)}`,
        '',
        ...codeNotes(code).flatMap(n => [n, '']),
        `- **Produto:** ${med.nameRaw}`,
        `- **Titular do registro:** ${med.manufacturerRaw}`,
        `- **CNPJ:** ${med.manufacturerCnpj || 'N/D'}`,
        `- **Categoria:** ${med.categoryRaw || 'N/D'}`,
        `- **Princípio(s) ativo(s):** ${med.activeIngredientsRaw || 'N/D'}`,
        `- **Vencimento:** ${formatMonthYear(med.registrationExpiry)}`,
        ...(expired ? ['', 'A data de vencimento já passou, mas a Anvisa mantém o registro como ativo nesta base.'] : []),
        '',
        HOLDER_NOTE,
      ].join('\n');
    },
  }),

  tool({
    name: 'list_therapeutic_classes',
    title: 'Listar classes terapêuticas',
    description: 'Lista as classes terapêuticas usadas na base de medicamentos da Anvisa, das mais às menos numerosas.',
    input: z.object({ limit: limit(200, 50), offset }),
    datasets: ['medications'],
    run({ limit, offset }) {
      const found = medicationStore.listTherapeuticClasses();
      return page(found, limit, offset, 'classe(s) terapêutica(s)', shown =>
        numbered(shown.map(c => `**${c.code}**: ${c.medicationCount} medicamento(s)`), '\n', offset));
    },
  }),

  tool({
    name: 'search_by_cid',
    title: 'Buscar na CID-10',
    description: 'Busca códigos da CID-10 (Classificação Internacional de Doenças) por código, como E11, ou por nome da doença em português.',
    input: z.object({
      query: z.string().trim().min(1).max(100).describe('Código CID-10 ou nome da doença'),
      include_subcategories: z.boolean().default(false).describe('Incluir subcategorias'),
      limit: limit(50, 10),
      offset,
    }),
    datasets: ['cid10'],
    run({ query, include_subcategories, limit, offset }) {
      const all = cid10Store.search(query, Infinity);
      const categories = all.filter(e => !e.isSubcategory);
      const found = include_subcategories || categories.length === 0 ? all : categories;
      if (found.length === 0) return `Nada encontrado para "${query}" na CID-10.`;
      return page(found, limit, offset, `resultado(s) da CID-10 para "${query}"`, shown => shown.map(e =>
        `- **${e.code}**: ${e.description}${e.isSubcategory ? ` (subcategoria de ${e.parentCode})` : ''}`).join('\n'));
    },
  }),

  tool({
    name: 'get_cid_info',
    title: 'Ver código da CID-10',
    description: 'Retorna a descrição de um código da CID-10 e suas subcategorias. Não relaciona medicamentos: a base da Anvisa não informa indicação.',
    input: z.object({ code_or_name: z.string().trim().min(1).max(100).describe('Código CID-10 ou nome da doença') }),
    datasets: ['cid10'],
    run({ code_or_name }) {
      const entry = cid10Store.getByCode(code_or_name) ?? cid10Store.search(code_or_name, 1)[0];
      if (!entry) return `"${code_or_name}" não encontrado na CID-10. Use \`search_by_cid\` para achar o código.`;
      const lines = [
        `## ${entry.code}: ${entry.description}`,
        '',
        `- **Tipo:** ${entry.isSubcategory ? `subcategoria de ${entry.parentCode}` : 'categoria'}`,
      ];
      const subs = entry.isSubcategory ? [] : cid10Store.getSubcategories(entry.code);
      if (subs.length > 0) lines.push('', `### Subcategorias (${subs.length})`, ...subs.map(s => `- **${s.code}**: ${s.description}`));
      return lines.join('\n');
    },
  }),

  tool({
    name: 'search_cannabis_products',
    title: 'Buscar produtos de cannabis',
    description: 'Busca os produtos de cannabis autorizados pela Anvisa por nome, princípio ativo ou fabricante. Sem busca, lista todos.',
    input: z.object({
      query: text('Nome do produto, princípio ativo ou fabricante').optional(),
      manufacturer: text('Filtro por fabricante').optional(),
      active_only: z.boolean().default(false).describe('Só autorizações válidas'),
      limit: limit(100, 50),
      offset,
    }),
    datasets: ['cannabis'],
    run({ query, manufacturer, active_only, limit, offset }) {
      const mfn = manufacturer && normalize(manufacturer);
      const found = cannabisStore.search(query, Infinity)
        .filter(p => (!mfn || p.manufacturer.includes(mfn)) && (!active_only || p.registrationStatus === 'VALIDO'));
      if (found.length === 0) return 'Nenhum produto de cannabis encontrado com esses filtros.';
      return page(found, limit, offset, 'produto(s) de cannabis', shown => numbered(shown.map(p =>
        `**${p.nameRaw}**\n   - Empresa: ${p.manufacturerRaw} (CNPJ ${p.manufacturerCnpj || 'N/D'})\n   - Princípio ativo: ${p.activeIngredientRaw || 'N/D'}\n   - Registro: ${p.registrationNumber} (${p.registrationStatusRaw || 'N/D'})\n   - Vencimento: ${formatMonthYear(p.registrationExpiry)}`,
      ), '\n\n', offset));
    },
  }),

  tool({
    name: 'list_cannabis_manufacturers',
    title: 'Listar fabricantes de cannabis',
    description: 'Lista as empresas com produtos de cannabis na base da Anvisa, com a contagem de produtos.',
    input: z.object({ active_only: z.boolean().default(false).describe('Só empresas com produto válido') }),
    datasets: ['cannabis'],
    run({ active_only }) {
      const found = cannabisStore.listManufacturers().filter(m => !active_only || m.activeCount > 0);
      return `${countLabel(found.length, found.length, 'empresa(s) com produtos de cannabis')}\n\n${numbered(found.map(m =>
        `**${m.nameRaw}**: ${m.productCount} produto(s), ${m.activeCount} válido(s)`))}`;
    },
  }),

  tool({
    name: 'search_supplements',
    title: 'Buscar suplementos alimentares',
    description: 'Busca suplementos alimentares registrados ou notificados na Anvisa por nome do produto ou marca.',
    input: z.object({
      query: text('Nome do produto ou marca, por exemplo "creatina"'),
      manufacturer: text('Filtro por fabricante').optional(),
      active_only: z.boolean().default(true).describe('Só produtos ativos'),
      limit: limit(100, 20),
      offset,
    }),
    datasets: ['supplements'],
    run({ query, manufacturer, active_only, limit, offset }) {
      const mfn = manufacturer && normalize(manufacturer);
      const found = supplementsStore.search(query, Infinity)
        .filter(s => (!mfn || s.manufacturer.includes(mfn)) && (!active_only || s.registrationStatus === 'VALIDO'));
      if (found.length === 0) return `Nenhum suplemento encontrado para "${query}".`;
      return page(found, limit, offset, `suplemento(s) para "${query}"`, shown => numbered(shown.map(s => {
        const brands = s.brands.length > 0 ? `\n   - Marcas: ${s.brands.slice(0, 6).join(', ')}${s.brands.length > 6 ? '…' : ''}` : '';
        return `**${truncate(s.nameRaw, 120)}**\n   - Empresa: ${s.manufacturerRaw}${brands}\n   - Registro: ${s.registrationNumber} (${s.registrationStatusRaw || 'N/D'})`;
      }), '\n\n', offset));
    },
  }),

  tool({
    name: 'get_supplement_details',
    title: 'Ver ficha do suplemento',
    description: 'Retorna a ficha de um suplemento alimentar na Anvisa: empresa, marcas, tipo de regularização, situação, vencimento e as alegações declaradas no registro. Quando vários produtos atendem ao nome, lista os cadastros e não mostra ficha: pergunte à pessoa qual é o dela e não escolha por conta própria.',
    input: z.object({
      registration_number: text('Número de registro ou notificação').optional(),
      name: text('Nome do produto').optional(),
    }),
    datasets: ['supplements'],
    run({ registration_number, name }) {
      if (!registration_number && !name) return 'Informe registration_number ou name.';
      let supp = registration_number ? supplementsStore.getByRegistration(registration_number) : undefined;
      if (!registration_number) {
        const all = supplementsStore.search(name!, Infinity);
        const wanted = normalize(name!);
        const exact = all.filter(x => x.name === wanted || x.brandsNormalized.includes(wanted));
        const pool = exact.length > 0 ? exact : all;
        if (pool.length > 1) {
          const MAX = 15;
          return [
            `## "${name}": é preciso escolher o produto`,
            `Há **${pool.length} cadastros** de suplemento que atendem a esta busca. Cada um tem empresa, marcas e alegações próprias, por isso nenhuma ficha foi mostrada ainda.`,
            numbered(pool.slice(0, MAX).map(x => `${truncate(x.nameRaw, 100)} (${x.manufacturerRaw}), registro ${x.registrationNumber}: ${x.registrationStatusRaw || 'situação não informada'}`)),
            ...(pool.length > MAX ? [`E mais ${pool.length - MAX}. Para ver todos, use \`search_supplements\`.`] : []),
            '**Antes de continuar, pergunte à pessoa qual é o produto dela:** a marca, a empresa ou o número que está na embalagem. Não escolha por ela. Depois repita a consulta com `registration_number`.',
          ].join('\n\n');
        }
        supp = pool[0];
      }
      if (!supp) return `Suplemento "${registration_number ?? name}" não encontrado.`;
      const lines = [
        `## ${supp.nameRaw}`,
        '',
        `- **Empresa:** ${supp.manufacturerRaw}`,
        `- **CNPJ:** ${supp.manufacturerCnpj || 'N/D'}`,
        `- **Categoria:** ${supp.category}`,
        `- **Marcas:** ${truncate(supp.brands.join(', ') || 'N/D', 800)}`,
        `- **Registro:** ${supp.registrationNumber}`,
        `- **Situação:** ${supp.registrationStatusRaw || 'N/D'}`,
        `- **Vencimento:** ${formatMonthYear(supp.registrationExpiry)}`,
      ];
      if (supp.functionalClaims) lines.push('', '### Alegações declaradas no registro', truncate(supp.functionalClaims, 1500));
      return lines.join('\n');
    },
  }),

  tool({
    name: 'list_supplement_manufacturers',
    title: 'Listar fabricantes de suplementos',
    description: 'Lista fabricantes de suplementos alimentares na base da Anvisa, do maior para o menor número de produtos.',
    input: z.object({
      filter: text('Parte do nome do fabricante').optional(),
      active_only: z.boolean().default(true).describe('Só fabricantes com produto ativo'),
      limit: limit(500, 50),
      offset,
    }),
    datasets: ['supplements'],
    run({ filter, active_only, limit, offset }) {
      const found = supplementsStore.listManufacturers(filter, Infinity, active_only);
      if (found.length === 0) return 'Nenhum fabricante de suplementos encontrado.';
      return page(found, limit, offset, 'fabricante(s) de suplementos', shown => numbered(shown.map(m =>
        `**${m.nameRaw}**: ${m.productCount} produto(s), ${m.activeCount} ativo(s)`), '\n', offset));
    },
  }),

  tool({
    name: 'list_ai_answer_studies',
    title: 'Listar estudos sobre respostas de IA',
    description:
      'Lista os estudos publicados pela GenSearch Me sobre o que modelos de IA respondem a perguntas de saúde no Brasil, do mais novo para o mais antigo, com tema, data e código. Medem respostas de IA: não avaliam nem recomendam medicamentos.',
    input: z.object({ limit: limit(200, 100) }),
    datasets: [],
    run({ limit }) {
      const shown = studies.slice(0, limit);
      return `${countLabel(shown.length, studies.length, 'estudo(s) sobre respostas de IA')}\n\n${numbered(shown.map(s =>
        `${studyHeading(s)}\n   - ${s.summary}${s.molecules.length > 0 ? `\n   - Moléculas: ${s.molecules.join(', ')}` : ''}`), '\n\n')}\n\n${STUDY_NOTICE}`;
    },
  }),

  tool({
    name: 'search_ai_answer_studies',
    title: 'Buscar nos estudos sobre respostas de IA',
    description:
      'Procura uma molécula, marca, laboratório ou assunto nos estudos publicados pela GenSearch Me sobre o que modelos de IA respondem no Brasil. Retorna os estudos em que o nome aparece, com o percentual de respostas que o citam quando ele foi publicado. Medem respostas de IA: não avaliam nem recomendam medicamentos.',
    input: z.object({ query: text('Molécula, marca, laboratório ou assunto, como "semaglutida"') }),
    datasets: [],
    run({ query }) {
      const found = searchStudies(query);
      if (found.length === 0) {
        return `Nenhum estudo publicado traz "${query}". Isso não mostra se as IAs conhecem o nome: só que ele não está nos resultados publicados.\n\nPara ver os estudos que existem, use \`list_ai_answer_studies\`.`;
      }
      const usesAnvisa = found.some(m => m.viaAnvisa.length > 0);
      return `**${found.length} estudo(s) para "${query}":**\n\n${numbered(found.map(({ study, results, topics, viaAnvisa }) => [
        studyHeading(study),
        ...results.map(r => `   - ${r.label} (${r.entity}): ${formatPercent(r.percent)}, ${r.count} respostas. Medida: ${r.chart.toLowerCase()}`),
        ...(topics.length > 0 ? [`   - Trata de: ${topics.join(', ')}`] : []),
        ...(viaAnvisa.length > 0
          ? [`   - O estudo trata de ${viaAnvisa.join(', ')}, e "${query}" consta na Anvisa com registro ativo dessa molécula. Os resultados publicados não mostram esse nome em separado`]
          : []),
      ].join('\n')), '\n\n')}\n\n${STUDY_NOTICE}${usesAnvisa ? sourceLine(['medications']) : ''}`;
    },
  }),

  tool({
    name: 'get_ai_answer_study',
    title: 'Ver estudo sobre respostas de IA',
    description:
      'Retorna um estudo da GenSearch Me sobre o que modelos de IA respondem: principais resultados, gráficos, método e limites. Nos aplicativos compatíveis, mostra um cartão interativo. Mede respostas de IA: não avalia nem recomenda medicamentos.',
    input: z.object({ study_id: text('Código do estudo, informado pela lista ou pela busca de estudos') }),
    datasets: [],
    ui: STUDY_CARD_URI,
    run({ study_id }) {
      const study = studies.find(s => s.id === study_id.toLowerCase());
      if (!study) return `Nenhum estudo com o código "${study_id}". Códigos disponíveis: ${studies.map(s => s.id).join(', ')}.`;
      return { text: studyText(study), structured: { ...study, notice: STUDY_NOTICE, source: 'GenSearch Me' } };
    },
  }),

  tool({
    name: 'compare_ai_answer_study',
    title: 'Cruzar respostas de um estudo',
    description:
      'Cruza as respostas de um estudo da GenSearch Me: percentual que cita cada marca ou laboratório, por provedor, modelo ou pergunta. Aceita filtros, inclusive só as respostas que citam um nome. Não traz o texto das respostas. IAs com e sem busca na web são medidas separadas. Mede respostas de IA: não avalia nem recomenda medicamentos.',
    input: z.object({
      study_id: text('Código do estudo, informado pela lista ou pela busca de estudos'),
      group_by: z.enum(['provider', 'model', 'question']).default('provider').describe('Uma linha por provedor, modelo ou pergunta'),
      names: z.array(text('Nome')).max(8).optional()
        .describe('Marcas ou laboratórios do estudo. Também aceita "Outras marcas" e "Orienta a falar com profissional de saúde". Sem ele, usa os nomes do estudo'),
      citing: text('Só as respostas que citam este nome').optional(),
      provider: text('Só este provedor, como "OpenAI"').optional(),
      model: text('Só este modelo').optional(),
      question: text('Só esta pergunta, pelo código, como "T1_Q2"').optional(),
      web_search: z.boolean().default(false).describe('true mostra as IAs que pesquisam na web; false, as que respondem sem pesquisar'),
      limit: limit(60, 20),
    }),
    datasets: [],
    ui: STUDY_CARD_URI,
    run({ study_id, group_by, names, citing, provider, model, question, web_search, limit }) {
      const study = studies.find(s => s.id === study_id.toLowerCase());
      const table = study && tables.get(study.id);
      if (!study || !table) return `O estudo "${study_id}" não tem cruzamentos. Disponíveis: ${[...tables.keys()].join(', ')}.`;
      try {
        const result = crossTable(table, { groupBy: group_by, webSearch: web_search, names, citing, provider, model, question });
        if (result.total.total === 0) return 'Nenhuma resposta do estudo atende a esses filtros.';
        return crossOutput(study, result, GROUPS[group_by], limit);
      } catch (error) {
        if (error instanceof CrossError) return error.message;
        throw error;
      }
    },
  }),
];

const byName = new Map(TOOLS.map(t => [t.name, t]));

/** A CMED publica uma lista por mês: passado esse prazo, a resposta avisa que pode haver uma mais nova. */
export const PRICES_STALE_DAYS = 40;

function staleWarning(datasets: DatasetKey[]): string {
  const { meta } = datasetStatus('prices');
  if (!datasets.includes('prices') || !meta) return '';
  const days = Math.floor((Date.now() - Date.parse(meta.dataDate)) / 86_400_000);
  if (days <= PRICES_STALE_DAYS) return '';
  return `\n\n**Atenção:** a lista de preços da CMED usada aqui é de ${formatDateBR(meta.dataDate)}, de ${days} dias atrás. A CMED publica uma lista nova por mês: confira a edição em vigor em ${CMED_PAGE}.`;
}

const textResult = (message: string, isError?: boolean): ToolResult =>
  ({ content: [{ type: 'text', text: message }], ...(isError ? { isError } : {}) });

/** Executa uma ferramenta. Retorna undefined se ela não existir. */
export async function callTool(name: string, args: unknown): Promise<ToolResult | undefined> {
  const def = byName.get(name);
  if (!def) return undefined;

  const startedAt = Date.now();
  // Só o nome e o tempo vão para o log: o conteúdo da consulta não é registrado.
  const log = (outcome: string) => console.error(`[Tool] ${name} ${outcome} ${Date.now() - startedAt} ms`);

  try {
    for (const key of def.datasets) {
      const state = await waitForDataset(key, LOAD_TIMEOUT_MS);
      if (state !== 'ready') {
        log(state);
        return textResult(
          state === 'loading'
            ? 'A base ainda está carregando. Tente de novo em alguns segundos.'
            : `Base indisponível no momento (${SOURCES[key]}). Tente de novo mais tarde.`,
          true,
        );
      }
    }
    const output = def.run(args);
    const result = textResult((typeof output === 'string' ? output : output.text) + staleWarning(def.datasets) + sourceLine(def.datasets));
    if (typeof output !== 'string') result.structuredContent = output.structured;
    log('ok');
    return result;
  } catch (error) {
    if (error instanceof z.ZodError) {
      log('parâmetros inválidos');
      return textResult(`Parâmetros inválidos: ${error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`, true);
    }
    log('erro');
    console.error(`[Tool] ${SERVER.NAME}`, error);
    return textResult('Erro interno ao consultar a base.', true);
  }
}
