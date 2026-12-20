import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');

export const ASSETS_DIR = path.join(ROOT, 'assets');

/** Textos das bulas extraídos dos PDFs da Anvisa. A pasta é opcional: sem ela, get_bula devolve só o endereço oficial. */
export const BULAS_DIR = path.resolve(process.env.BULAS_DIR || path.join(DATA_DIR, 'bulas'));

/** Cópia semanal validada pelo workflow build-data.yml. Só é usada se for recente. */
export const RELEASE_BASE = 'https://github.com/RodrigoFlorencio86/medicamentos-brasil-para-ia/releases/latest/download';

export const SERVER = {
  NAME: 'mcp-saude-br',
  TITLE: 'Saúde Brasil por GenSearch Me',
  VERSION: version,
  WEBSITE: 'https://www.gensearch.me',
  PRIVACY_PATH: '/privacidade',
  TERMS_PATH: '/termos',
  DESCRIPTION:
    'Consulta a dados públicos brasileiros de saúde: medicamentos, suplementos e produtos de cannabis da Anvisa, preços da CMED e CID-10. Inclui estudos da GenSearch Me sobre respostas de IA.',
} as const;
