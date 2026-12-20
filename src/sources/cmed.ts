import { parse } from 'csv-parse/sync';
import { DAY_MS, dedupeLines, type DatasetSpec, type SourceFile } from '../data/dataset.js';
import { ICMS_RATES, type MedicationPrice, type RateTable } from '../data/types.js';
import { normalize } from '../utils/text.js';
import { isZip, xlsxToCsv } from '../utils/xlsx.js';

type Row = Record<string, string | undefined>;

/** "7663,54*" e "1.234,50" viram número; vazio vira undefined. */
export function parsePrice(raw: string | undefined): number | undefined {
  const n = parseFloat((raw ?? '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function rates(row: Row, prefix: 'PF' | 'PMC'): RateTable {
  const table: RateTable = {};
  for (const rate of ICMS_RATES) {
    const value = parsePrice(row[`${prefix}${rate}%`]);
    if (value !== undefined) table[rate] = value;
  }
  return table;
}

/** "PF 17,5 %" e "PF 0%" vêm com espaços diferentes: a chave fica "PF17,5%". */
function columnName(header: string): string {
  const h = header.trim();
  return /^(PF|PMC) [\d,]+ ?%$/.test(h) ? h.replace(/\s/g, '') : h;
}

/**
 * Lê TA_PRECO_MEDICAMENTO.csv (UTF-8), a lista de preços ao consumidor da CMED.
 * Ela substituiu TA_PRECOS_MEDICAMENTOS.csv, que só traz PF a 0% e 18%.
 */
export function parsePrices(data: Buffer): MedicationPrice[] {
  const rows = parse(data.toString('utf8'), {
    delimiter: ';',
    columns: (header: string[]) => header.map(columnName),
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
    relax_quotes: true,
  }) as Row[];

  return rows.flatMap(row => {
    const productRaw = row.PRODUTO;
    if (!productRaw) return [];
    const substanceRaw = row['SUBSTÂNCIA'] ?? '';
    return [{
      productRaw,
      product: normalize(productRaw),
      substanceRaw,
      substance: normalize(substanceRaw),
      laboratory: row['LABORATÓRIO'] ?? '',
      registrationNumber: (row.REGISTRO ?? '').replace(/\D/g, '').slice(0, 9),
      presentationCode: (row.REGISTRO ?? '').replace(/\D/g, ''),
      presentation: row['APRESENTAÇÃO'] ?? '',
      eans: [...new Set(['EAN 1', 'EAN 2', 'EAN 3'].map(c => (row[c] ?? '').replace(/\D/g, '')).filter(e => e.length >= 8))],
      category: row['TIPO DE PRODUTO (STATUS DO PRODUTO)'] ?? '',
      tarja: row.TARJA?.startsWith('-') ? undefined : row.TARJA,
      hospitalOnly: row['RESTRIÇÃO HOSPITALAR'] === 'Sim',
      pfNoTax: parsePrice(row['PF Sem Impostos']),
      pf: rates(row, 'PF'),
      pmc: rates(row, 'PMC'),
    }];
  });
}

/** Página da CMED com a lista em vigor. Os dados abertos da Anvisa pararam na lista de 09/10/2026. */
export const CMED_PAGE = 'https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos';

/**
 * Acha na página da CMED a planilha mais nova da lista de preços ao consumidor
 * ("lista_pmc_AAAAMMDD_...xlsx"). A data do nome é a da publicação.
 */
export function findPmcFiles(html: string): SourceFile[] {
  const found = new Map<string, SourceFile>();
  for (const m of html.matchAll(/(\/anvisa\/pt-br\/assuntos\/medicamentos\/cmed\/precos\/arquivos\/lista_pmc_(\d{4})(\d{2})(\d{2})_\d+\.xlsx)(?:\/|\\u002F)@@download(?:\/|\\u002F)file/g)) {
    const url = `https://www.gov.br${m[1]}/@@download/file`;
    found.set(url, { url, dataDate: `${m[2]}-${m[3]}-${m[4]}T12:00:00.000Z` });
  }
  return [...found.values()].sort((a, b) => b.dataDate!.localeCompare(a.dataDate!));
}

async function discoverPmc(): Promise<SourceFile[]> {
  const res = await fetch(CMED_PAGE, { headers: { 'User-Agent': 'mcp-saude-br' }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`página da CMED: HTTP ${res.status}`);
  const files = findPmcFiles(await res.text());
  if (files.length === 0) throw new Error('página da CMED sem a planilha da lista de preços');
  return files.slice(0, 1);
}

/** A planilha da CMED vira o mesmo texto dos dados abertos, para o cache e a cópia do pacote. */
export const prepareCmed = (data: Buffer): Buffer => (isZip(data) ? xlsxToCsv(data, ['PRODUTO', 'REGISTRO']) : dedupeLines(data));

export const pricesSpec: DatasetSpec<MedicationPrice> = {
  file: 'cmed-precos-consumidor.csv',
  label: 'Preços CMED',
  discover: discoverPmc,
  // Reserva, se a página falhar: dados abertos da Anvisa, que podem estar atrasados.
  sourceUrls: [
    'https://dados.anvisa.gov.br/dados/TA_PRECO_MEDICAMENTO.csv',
    'https://dados.anvisa.gov.br/TA_PRECO_MEDICAMENTO.csv',
  ],
  minCount: 20_000,
  maxAgeMs: DAY_MS,
  prepare: prepareCmed,
  parse: parsePrices,
};
