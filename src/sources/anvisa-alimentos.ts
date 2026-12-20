import { WEEK_MS, type DatasetSpec } from '../data/dataset.js';
import type { Supplement } from '../data/types.js';
import { normalize, parseAnvisaDate, parseRegistrationStatus } from '../utils/text.js';

/**
 * Parseia o CSV de alimentos/suplementos da ANVISA.
 *
 * Por que parse manual em vez de csv-parse: o CSV tem aspas malformadas
 * (linha 148+) e campos longos com `;` literal não-escapado dentro
 * (DS_ALEGACAO_FUNCIONAL pode conter dezenas de `;`), o que faz csv-parse
 * abortar mesmo com `relax_quotes` + `skip_records_with_error`.
 *
 * Estratégia: split simples por `;`, preservando o número de colunas do
 * header. Quando uma linha tem MAIS colunas que o header (overflow do
 * campo claims), juntamos as colunas extras de volta no campo
 * DS_ALEGACAO_FUNCIONAL e mantemos a última coluna (DT_CARGA_ETL).
 * Aspas em torno dos campos são removidas no fim.
 *
 * O arquivo mistura suplementos com água mineral, conservas, aditivos e até
 * embalagens. Só as categorias de suplemento entram na base.
 *
 * Um em cada cinco registros vem repetido, com todos os campos que usamos
 * iguais ou só o vencimento diferente: fica um por número, o que vence depois.
 */
export function parseSupplements(data: Buffer): Supplement[] {
  const text = data.toString('latin1');

  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]).map(h => h.trim());
  const expectedCols = headers.length;
  const claimsIdx = headers.findIndex(h => h === 'DS_ALEGACAO_FUNCIONAL');

  const byRegistration = new Map<string, Supplement>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim() === '') continue;

    let cols = splitCsvLine(line);

    // Overflow: campo de alegações tem `;` literal — junta de volta no
    // claims e preserva a última coluna (DT_CARGA_ETL) na posição final.
    if (cols.length > expectedCols && claimsIdx >= 0) {
      const overflow = cols.length - expectedCols;
      const merged = cols.slice(claimsIdx, claimsIdx + 1 + overflow).join(';');
      cols = [
        ...cols.slice(0, claimsIdx),
        merged,
        ...cols.slice(claimsIdx + 1 + overflow),
      ];
    }

    if (cols.length < expectedCols - 2) continue; // linha truncada/inválida

    const row: Record<string, string> = {};
    for (let c = 0; c < expectedCols; c++) {
      row[headers[c]] = (cols[c] ?? '').trim();
    }

    const supp = rowToSupplement(row);
    if (!supp) continue;
    const key = supp.registrationNumber || `${supp.name}|${supp.manufacturer}`;
    const existing = byRegistration.get(key);
    if (!existing || (supp.registrationExpiry?.getTime() ?? 0) > (existing.registrationExpiry?.getTime() ?? 0)) {
      byRegistration.set(key, supp);
    }
  }

  return [...byRegistration.values()];
}

/**
 * Split de uma linha CSV por `;` respeitando aspas: `;` dentro de
 * `"..."` é tratado como literal (campo MARCAS frequentemente contém
 * `"MARCA1 ; MARCA2 ; MARCA3"`).
 *
 * Não tenta resolver aspas escapadas (`""` → `"`) porque o CSV da
 * ANVISA não escapa consistentemente — apenas remove as aspas externas
 * de cada campo.
 */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ';' && !inQuotes) {
      fields.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  fields.push(current.trim());
  return fields;
}

function rowToSupplement(row: Record<string, string>): Supplement | null {
  const nameRaw = (row.NO_PRODUTO ?? '').trim();
  const category = (row.DS_CATEGORIA_PRODUTO ?? '').trim();
  if (!nameRaw || !/suplement/i.test(category)) return null;

  const registrationNumber = (row.NU_REGISTRO_NOTIFICACAO_PRODUTO ?? row.NU_REGISTRO ?? row.NU_PROCESSO ?? '').trim();
  const manufacturerRaw = (row.NO_RAZAO_SOCIAL_EMPRESA ?? '').trim();
  const cnpj = (row.NU_CNPJ_EMPRESA ?? '').trim().replace(/\D/g, '');
  const statusRaw = (row.SITUACAO_REGISTRO ?? '').trim();
  const expiryRaw = (row.DT_VENCIMENTO_REGISTRO ?? '').trim();
  const claims = (row.DS_ALEGACAO_FUNCIONAL ?? '').trim() || undefined;

  // Marcas vêm separadas por `;` ou `,` no campo MARCAS
  const marcasRaw = (row.MARCAS ?? '').trim();
  const brands = marcasRaw
    ? marcasRaw.split(/[;,]/).map(s => s.trim()).filter(s => s.length > 0)
    : [];

  return {
    registrationNumber,
    nameRaw,
    name: normalize(nameRaw),
    manufacturerRaw,
    manufacturer: normalize(manufacturerRaw),
    manufacturerCnpj: cnpj,
    brands,
    brandsNormalized: brands.map(b => normalize(b)),
    category,
    registrationStatus: parseRegistrationStatus(statusRaw),
    registrationStatusRaw: statusRaw,
    registrationExpiry: parseAnvisaDate(expiryRaw),
    functionalClaims: claims,
  };
}

export const supplementsSpec: DatasetSpec<Supplement> = {
  file: 'anvisa-alimentos.csv',
  label: 'Suplementos',
  sourceUrls: [
    'https://dados.anvisa.gov.br/dados/CONSULTAS/PRODUTOS/TA_CONSULTA_ALIMENTOS.CSV',
    'https://dados.anvisa.gov.br/CONSULTAS/PRODUTOS/TA_CONSULTA_ALIMENTOS.CSV',
  ],
  minCount: 10_000,
  maxAgeMs: WEEK_MS,
  parse: parseSupplements,
};
