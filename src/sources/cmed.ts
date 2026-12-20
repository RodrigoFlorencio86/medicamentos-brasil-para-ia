import { parse } from 'csv-parse/sync';
import { WEEK_MS, type DatasetSpec } from '../data/dataset.js';
import { ICMS_RATES, type MedicationPrice, type RateTable } from '../data/types.js';
import { normalize } from '../utils/text.js';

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
      presentation: row['APRESENTAÇÃO'] ?? '',
      ean: row['EAN 1']?.replace(/\D/g, '') || undefined,
      category: row['TIPO DE PRODUTO (STATUS DO PRODUTO)'] ?? '',
      tarja: row.TARJA?.startsWith('-') ? undefined : row.TARJA,
      hospitalOnly: row['RESTRIÇÃO HOSPITALAR'] === 'Sim',
      pfNoTax: parsePrice(row['PF Sem Impostos']),
      pf: rates(row, 'PF'),
      pmc: rates(row, 'PMC'),
    }];
  });
}

export const pricesSpec: DatasetSpec<MedicationPrice> = {
  file: 'cmed-precos-consumidor.csv',
  label: 'Preços CMED',
  sourceUrls: [
    'https://dados.anvisa.gov.br/dados/TA_PRECO_MEDICAMENTO.csv',
    'https://dados.anvisa.gov.br/TA_PRECO_MEDICAMENTO.csv',
  ],
  minCount: 20_000,
  maxAgeMs: WEEK_MS,
  parse: parsePrices,
};
