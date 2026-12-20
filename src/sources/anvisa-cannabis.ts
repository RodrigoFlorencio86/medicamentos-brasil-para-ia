import { parse } from 'csv-parse/sync';
import { WEEK_MS, type DatasetSpec } from '../data/dataset.js';
import type { CannabisProduct } from '../data/types.js';
import { normalize, parseAnvisaDate, parseRegistrationStatus } from '../utils/text.js';

/**
 * Lê TA_CONSULTA_PRODUTOS_CANNABIS.CSV por posição, porque o arquivo já foi
 * publicado com e sem cabeçalho.
 *
 *   0 processo, 2 empresa, 3 vencimento (data), 4 vencimento (MMAAAA), 5 CNPJ,
 *   6 produto, 8 registro, 19 princípio ativo, 20 situação
 */
export function parseCannabis(data: Buffer): CannabisProduct[] {
  const rows = parse(data.toString('latin1'), {
    delimiter: ';',
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
    relax_quotes: true,
  }) as string[][];
  return rows
    .filter(row => row[0] !== 'NU_PROCESSO')
    .map(rowToCannabisProduct)
    .filter((p): p is CannabisProduct => p !== null);
}

function rowToCannabisProduct(row: string[]): CannabisProduct | null {
  const processNumber = (row[0] ?? '').trim();
  const manufacturerRaw = (row[2] ?? '').trim();
  const cnpj = (row[5] ?? '').trim().replace(/\D/g, '');
  const nameRaw = (row[6] ?? '').trim();
  const registrationNumber = (row[8] ?? '').trim() || processNumber;
  const activeRaw = (row[19] ?? '').trim();
  const statusRaw = (row[20] ?? '').trim();
  const expiryRaw = (row[4] || row[3] || '').trim();

  if (!nameRaw) return null;

  return {
    processNumber,
    registrationNumber,
    nameRaw,
    name: normalize(nameRaw),
    manufacturerRaw,
    manufacturer: normalize(manufacturerRaw),
    manufacturerCnpj: cnpj,
    activeIngredientRaw: activeRaw,
    activeIngredient: normalize(activeRaw),
    registrationStatus: parseRegistrationStatus(statusRaw),
    registrationStatusRaw: statusRaw,
    registrationExpiry: parseAnvisaDate(expiryRaw),
  };
}

export const cannabisSpec: DatasetSpec<CannabisProduct> = {
  file: 'anvisa-cannabis.csv',
  label: 'Cannabis',
  sourceUrls: [
    'https://dados.anvisa.gov.br/dados/CONSULTAS/PRODUTOS/TA_CONSULTA_PRODUTOS_CANNABIS.CSV',
    'https://dados.anvisa.gov.br/CONSULTAS/PRODUTOS/TA_CONSULTA_PRODUTOS_CANNABIS.CSV',
  ],
  minCount: 30,
  maxAgeMs: WEEK_MS,
  parse: parseCannabis,
};
