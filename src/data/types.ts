// ============================================================
// Tipos centrais do MCP Server de Saúde Brasileiro
// ============================================================

/** Categorias regulatórias de medicamentos conforme ANVISA */
export type MedicationCategory =
  | 'GENERICO'
  | 'SIMILAR'
  | 'NOVO'
  | 'BIOLOGICO'
  | 'FITOTERAPICO'
  | 'DINAMIZADO'
  | 'RADIOFARMACO'
  | 'OTHER';

/** Status de registro ANVISA */
export type RegistrationStatus = 'VALIDO' | 'VENCIDO' | 'CANCELADO' | 'OUTROS';

/** Alíquotas de ICMS publicadas na tabela da CMED */
export const ICMS_RATES = ['0', '12', '17', '17,5', '18', '19', '19,5', '20', '20,5', '21', '22', '22,5', '23'] as const;
export type IcmsRate = (typeof ICMS_RATES)[number];
export type RateTable = Partial<Record<IcmsRate, number>>;

/** Uma apresentação da tabela de preços da CMED */
export interface MedicationPrice {
  productRaw: string;
  product: string;
  substanceRaw: string;
  substance: string;
  laboratory: string;
  /** Nove primeiros dígitos, que identificam o produto na base de medicamentos */
  registrationNumber: string;
  /** Número completo da apresentação, como está na lista (13 dígitos) */
  presentationCode: string;
  presentation: string;
  /** Códigos de barras da apresentação (EAN 1, 2 e 3 da lista) */
  eans: string[];
  category: string;
  tarja?: string;
  /** Uso restrito a hospitais e clínicas: não tem preço ao consumidor */
  hospitalOnly: boolean;
  pfNoTax?: number;
  /** Preço Fábrica por alíquota de ICMS */
  pf: RateTable;
  /** Preço Máximo ao Consumidor por alíquota de ICMS */
  pmc: RateTable;
}

/** Representação interna de um medicamento (oriundo do CSV ANVISA) */
export interface Medication {
  /** Nome normalizado para busca (sem acentos, lowercase) */
  name: string;
  /** Nome original como consta no CSV */
  nameRaw: string;
  /** Nome do titular/fabricante normalizado */
  manufacturer: string;
  /** Nome do titular como consta no CSV */
  manufacturerRaw: string;
  /** CNPJ do titular */
  manufacturerCnpj: string;
  /** Nove dígitos do registro, ou vazio quando a base não informa */
  registrationNumber: string;
  /** Data de vencimento do registro */
  registrationExpiry?: Date;
  /** Número do processo administrativo */
  processNumber?: string;
  /** Categoria regulatória */
  category: MedicationCategory;
  /** Categoria como consta no CSV */
  categoryRaw: string;
  /** Princípios ativos normalizados (split em "+") */
  activeIngredients: string[];
  /** Princípios ativos originais */
  activeIngredientsRaw: string;
  /** Situação do registro */
  registrationStatus: RegistrationStatus;
  /** Classe terapêutica (quando disponível no CSV) */
  therapeuticClass?: string;
}

/** Entrada da tabela CID-10 (Classificação Internacional de Doenças) */
export interface Cid10Entry {
  /** Código CID-10 — 3 chars para categorias (ex: E11), 5 chars para subcategorias (ex: E11.0) */
  code: string;
  /** Descrição completa em português */
  description: string;
  /** Descrição abreviada */
  descriptionAbbrev?: string;
  /** true se for subcategoria (ex: E11.0), false se for categoria (ex: E11) */
  isSubcategory: boolean;
  /** Código da categoria pai (apenas subcategorias) */
  parentCode?: string;
  /** Entrada excluída/descontinuada */
  excluded?: boolean;
}

/**
 * Produto à base de cannabis (canabidiol etc.) regulamentado pela ANVISA.
 * Origem: TA_CONSULTA_PRODUTOS_CANNABIS.CSV (parse posicional).
 */
export interface CannabisProduct {
  /** Número do processo administrativo */
  processNumber: string;
  /** Número de registro/notificação ANVISA */
  registrationNumber: string;
  /** Nome do produto (raw) */
  nameRaw: string;
  /** Nome normalizado para busca */
  name: string;
  /** Razão social do fabricante (raw) */
  manufacturerRaw: string;
  /** Fabricante normalizado */
  manufacturer: string;
  /** CNPJ do fabricante */
  manufacturerCnpj: string;
  /** Princípio ativo (ex: "canabidiol") raw */
  activeIngredientRaw: string;
  /** Princípio ativo normalizado */
  activeIngredient: string;
  /** Situação do registro */
  registrationStatus: RegistrationStatus;
  /** Texto bruto da situação para exibição */
  registrationStatusRaw: string;
  /** Data de vencimento do registro */
  registrationExpiry?: Date;
}

/**
 * Suplemento alimentar registrado/notificado na ANVISA.
 * Origem: TA_CONSULTA_ALIMENTOS.CSV (com header).
 */
export interface Supplement {
  /** Número de registro/notificação */
  registrationNumber: string;
  /** Nome do produto raw */
  nameRaw: string;
  /** Nome normalizado */
  name: string;
  /** Razão social do fabricante raw */
  manufacturerRaw: string;
  /** Fabricante normalizado */
  manufacturer: string;
  /** CNPJ */
  manufacturerCnpj: string;
  /** Marcas associadas (lista, podem ser múltiplas separadas por ;) */
  brands: string[];
  /** Marcas normalizadas para busca */
  brandsNormalized: string[];
  /** Categoria do produto (ex: "Suplementos alimentares") */
  category: string;
  /** Situação do registro */
  registrationStatus: RegistrationStatus;
  registrationStatusRaw: string;
  /** Vencimento do registro (formato MMYYYY no CSV) */
  registrationExpiry?: Date;
  /** Alegações funcionais (texto longo) */
  functionalClaims?: string;
}
