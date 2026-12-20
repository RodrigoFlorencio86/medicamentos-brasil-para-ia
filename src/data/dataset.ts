import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { ASSETS_DIR, DATA_DIR, RELEASE_BASE } from '../config.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
const RELEASE_MAX_AGE_MS = 10 * DAY_MS;
export const WEEK_MS = 7 * DAY_MS;

/** Um arquivo a baixar e, quando a fonte informa, a data de publicação */
export interface SourceFile {
  url: string;
  dataDate?: string;
}

export interface DatasetSpec<T> {
  /** Nome do arquivo em cache, na release e em assets/ (sem .gz) */
  file: string;
  label: string;
  /** Endereços oficiais, em ordem. A Anvisa já moveu os arquivos entre a raiz e /dados/ mais de uma vez. */
  sourceUrls: string[];
  /** Procura o endereço do arquivo mais novo antes dos fixos (a CMED muda o nome a cada lista) */
  discover?: () => Promise<SourceFile[]>;
  /** Converte o que foi baixado no texto guardado em cache. Padrão: tira linhas repetidas */
  prepare?: (data: Buffer) => Buffer;
  /** Abaixo disso o arquivo é tratado como incompleto e descartado */
  minCount: number;
  maxAgeMs: number;
  parse: (data: Buffer) => T[];
}

export interface DatasetMeta {
  origin: 'official' | 'release' | 'snapshot';
  /** Data do arquivo na fonte (Last-Modified), não a data do download */
  dataDate: string;
  fetchedAt: string;
}

export interface ManifestEntry {
  file: string;
  dataDate: string;
  sourceUrl: string;
  recordCount: number;
}

export interface Manifest {
  generatedAt: string;
  datasets: ManifestEntry[];
}

export interface LoadedDataset<T> {
  items: T[];
  meta: DatasetMeta;
}

interface Candidate {
  data: Buffer;
  meta: DatasetMeta;
  alreadyCached?: boolean;
}

const localPath = (file: string) => path.join(DATA_DIR, file);
const metaPath = (file: string) => `${localPath(file)}.meta.json`;

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** Grava ao lado e renomeia, para outro processo nunca ler um arquivo pela metade. */
function writeAtomic(file: string, data: Buffer | string): void {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}

async function download(url: string, timeoutMs = 180_000): Promise<{ data: Buffer; lastModified?: string }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'mcp-saude-br' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const lastModified = res.headers.get('last-modified');
  return {
    data: Buffer.from(await res.arrayBuffer()),
    lastModified: lastModified ? new Date(lastModified).toISOString() : undefined,
  };
}

/**
 * Remove linhas idênticas. Em dezembro de 2026 o arquivo de medicamentos
 * repetia cada registro várias vezes: 230 mil linhas, 43 mil distintas.
 */
export function dedupeLines(data: Buffer): Buffer {
  return Buffer.from([...new Set(data.toString('latin1').split(/\r?\n/))].join('\n'), 'latin1');
}

/** Baixa da fonte oficial, tentando cada endereço conhecido. */
export async function downloadOfficial<T>(spec: DatasetSpec<T>): Promise<Candidate & { url: string }> {
  const errors: string[] = [];
  const sources: SourceFile[] = [];
  if (spec.discover) {
    try {
      sources.push(...await spec.discover());
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  sources.push(...spec.sourceUrls.map(url => ({ url })));
  for (const { url, dataDate } of sources) {
    try {
      const { data, lastModified } = await download(url);
      const now = new Date().toISOString();
      return {
        url,
        data: (spec.prepare ?? dedupeLines)(data),
        meta: { origin: 'official', dataDate: dataDate ?? lastModified ?? now, fetchedAt: now },
      };
    } catch (err) {
      errors.push(`${url}: ${(err as Error).message}`);
    }
  }
  throw new Error(errors.join('; '));
}

async function fromRelease<T>(spec: DatasetSpec<T>): Promise<Candidate> {
  const { data: raw } = await download(`${RELEASE_BASE}/manifest.json`, 15_000);
  const manifest = JSON.parse(raw.toString('utf8')) as Manifest;
  if (Date.now() - Date.parse(manifest.generatedAt) > RELEASE_MAX_AGE_MS) throw new Error('cópia antiga');
  const entry = manifest.datasets.find(d => d.file === `${spec.file}.gz`);
  if (!entry?.dataDate) throw new Error('arquivo ausente no manifesto');
  const { data } = await download(`${RELEASE_BASE}/${entry.file}`);
  return {
    data: zlib.gunzipSync(data),
    meta: { origin: 'release', dataDate: entry.dataDate, fetchedAt: new Date().toISOString() },
  };
}

function fromCache<T>(spec: DatasetSpec<T>): Candidate | undefined {
  const meta = readJson<DatasetMeta>(metaPath(spec.file));
  if (!meta || !fs.existsSync(localPath(spec.file))) return undefined;
  return { data: fs.readFileSync(localPath(spec.file)), meta, alreadyCached: true };
}

function fromSnapshot<T>(spec: DatasetSpec<T>): Candidate | undefined {
  const file = path.join(ASSETS_DIR, `${spec.file}.gz`);
  const manifest = readJson<Manifest>(path.join(ASSETS_DIR, 'manifest.json'));
  const entry = manifest?.datasets.find(d => d.file === `${spec.file}.gz`);
  if (!entry || !fs.existsSync(file)) return undefined;
  return {
    data: zlib.gunzipSync(fs.readFileSync(file)),
    meta: { origin: 'snapshot', dataDate: entry.dataDate, fetchedAt: new Date().toISOString() },
  };
}

export function isFresh(meta: DatasetMeta | undefined, maxAgeMs: number): boolean {
  return !!meta && meta.origin !== 'snapshot' && Date.now() - Date.parse(meta.fetchedAt) < maxAgeMs;
}

function accept<T>(spec: DatasetSpec<T>, candidate: Candidate): LoadedDataset<T> {
  const items = spec.parse(candidate.data);
  if (items.length < spec.minCount) {
    throw new Error(`apenas ${items.length} registros (mínimo ${spec.minCount})`);
  }
  if (!candidate.alreadyCached && candidate.meta.origin !== 'snapshot') {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeAtomic(localPath(spec.file), candidate.data);
    writeAtomic(metaPath(spec.file), JSON.stringify(candidate.meta));
  }
  return { items, meta: candidate.meta };
}

/**
 * Carrega um dataset da melhor origem disponível: cache recente, release
 * recente, fonte oficial e, se tudo falhar, a mais nova entre o cache vencido
 * e o snapshot do pacote. Um arquivo incompleto nunca substitui um bom.
 */
export async function loadDataset<T>(spec: DatasetSpec<T>): Promise<LoadedDataset<T>> {
  const log = (msg: string) => console.error(`[${spec.label}] ${msg}`);
  const cached = fromCache(spec);
  const online: Array<[string, () => Promise<Candidate>]> = [
    ['release', () => fromRelease(spec)],
    ['fonte oficial', () => downloadOfficial(spec)],
  ];
  if (cached && isFresh(cached.meta, spec.maxAgeMs)) online.unshift(['cache', async () => cached]);

  for (const [name, get] of online) {
    try {
      const loaded = accept(spec, await get());
      log(`${loaded.items.length} registros (${name}, dados de ${loaded.meta.dataDate.slice(0, 10)}).`);
      return loaded;
    } catch (err) {
      log(`${name} indisponível: ${(err as Error).message}`);
    }
  }

  const offline = [cached, fromSnapshot(spec)]
    .filter((c): c is Candidate => !!c)
    .sort((a, b) => Date.parse(b.meta.dataDate) - Date.parse(a.meta.dataDate));
  for (const candidate of offline) {
    try {
      const loaded = accept(spec, candidate);
      log(`usando cópia guardada, dados de ${loaded.meta.dataDate.slice(0, 10)}.`);
      return loaded;
    } catch (err) {
      log(`cópia guardada inválida: ${(err as Error).message}`);
    }
  }
  throw new Error(`[${spec.label}] nenhuma origem disponível`);
}
