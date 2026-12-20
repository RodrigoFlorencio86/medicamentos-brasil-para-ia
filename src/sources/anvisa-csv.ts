import { parse } from 'csv-parse/sync';
import { dedupeLines, WEEK_MS, type DatasetSpec } from '../data/dataset.js';
import type { Medication } from '../data/types.js';
import {
  normalize,
  parseActiveIngredients,
  parseAnvisaDate,
  parseCategory,
  parseManufacturer,
  parseRegistrationStatus,
} from '../utils/text.js';

type Row = Record<string, string | undefined>;

/**
 * Lê DADOS_ABERTOS_MEDICAMENTOS.csv. Desde 2026 o arquivo repete registros, e
 * alguns aparecem como "Ativo" e "Inativo" ao mesmo tempo. Conferidos contra a
 * base de abril de 2026 (uma linha por registro), 2.387 de 2.392 desses casos
 * eram ativos: por isso, basta uma linha ativa para o registro ser ativo.
 */
export function parseMedications(data: Buffer): Medication[] {
  const rows = parse(dedupeLines(data).toString('latin1'), {
    delimiter: ';',
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  }) as Row[];

  const byKey = new Map<string, Medication>();
  for (const row of rows) {
    const med = rowToMedication(row);
    if (!med) continue;
    const key = med.registrationNumber || [med.name, med.manufacturer, med.processNumber, row.DATA_FINALIZACAO_PROCESSO].join('|');
    const existing = byKey.get(key);
    if (!existing || (existing.registrationStatus !== 'VALIDO' && med.registrationStatus === 'VALIDO')) {
      byKey.set(key, med);
    }
  }
  return [...byKey.values()];
}

function rowToMedication(row: Row): Medication | null {
  const nameRaw = row.NOME_PRODUTO?.trim();
  if (!nameRaw) return null;

  const { cnpj, name: manufacturerRaw } = parseManufacturer(row.EMPRESA_DETENTORA_REGISTRO ?? '');
  const activeIngredientsRaw = row.PRINCIPIO_ATIVO?.trim() ?? '';

  return {
    name: normalize(nameRaw),
    nameRaw,
    manufacturer: normalize(manufacturerRaw),
    manufacturerRaw,
    manufacturerCnpj: cnpj,
    registrationNumber: row.NUMERO_REGISTRO_PRODUTO?.trim() ?? '',
    registrationExpiry: parseAnvisaDate(row.DATA_VENCIMENTO_REGISTRO ?? ''),
    processNumber: row.NUMERO_PROCESSO?.trim(),
    category: parseCategory(row.CATEGORIA_REGULATORIA ?? ''),
    categoryRaw: (row.CATEGORIA_REGULATORIA?.trim() ?? '').replace('FITOTER?PICO', 'Fitoterápico'),
    activeIngredients: parseActiveIngredients(activeIngredientsRaw),
    activeIngredientsRaw,
    registrationStatus: parseRegistrationStatus(row.SITUACAO_REGISTRO ?? ''),
    therapeuticClass: row.CLASSE_TERAPEUTICA?.trim() || undefined,
  };
}

export const medicationsSpec: DatasetSpec<Medication> = {
  file: 'anvisa-medicamentos.csv',
  label: 'Medicamentos',
  sourceUrls: [
    'https://dados.anvisa.gov.br/dados/DADOS_ABERTOS_MEDICAMENTOS.csv',
    'https://dados.anvisa.gov.br/DADOS_ABERTOS_MEDICAMENTOS.csv',
  ],
  minCount: 35_000,
  maxAgeMs: WEEK_MS,
  parse: parseMedications,
};
