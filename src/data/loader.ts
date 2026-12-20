import { supplementsSpec } from '../sources/anvisa-alimentos.js';
import { cannabisSpec } from '../sources/anvisa-cannabis.js';
import { medicationsSpec } from '../sources/anvisa-csv.js';
import { loadCid10 } from '../sources/cid10.js';
import { pricesSpec } from '../sources/cmed.js';
import { cannabisStore } from './cannabis-store.js';
import { cid10Store } from './cid10-store.js';
import { isFresh, loadDataset, type DatasetMeta, type DatasetSpec } from './dataset.js';
import { priceStore } from './price-store.js';
import { medicationStore } from './store.js';
import { supplementsStore } from './supplements-store.js';

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type DatasetKey = 'medications' | 'prices' | 'cannabis' | 'supplements' | 'cid10';

interface Status {
  state: 'loading' | 'ready' | 'failed';
  meta?: DatasetMeta;
  running: boolean;
  done: Promise<void>;
}

interface Job {
  key: DatasetKey;
  maxAgeMs: number;
  run(): Promise<DatasetMeta | undefined>;
}

const statuses = new Map<DatasetKey, Status>();

function datasetJob<T>(key: DatasetKey, spec: DatasetSpec<T>, store: { load(items: T[]): void }): Job {
  return {
    key,
    maxAgeMs: spec.maxAgeMs,
    async run() {
      const { items, meta } = await loadDataset(spec);
      store.load(items);
      return meta;
    },
  };
}

const JOBS: Job[] = [
  datasetJob('medications', medicationsSpec, medicationStore),
  datasetJob('prices', pricesSpec, priceStore),
  datasetJob('cannabis', cannabisSpec, cannabisStore),
  datasetJob('supplements', supplementsSpec, supplementsStore),
  {
    key: 'cid10',
    maxAgeMs: Infinity,
    async run() {
      cid10Store.load(loadCid10());
      return undefined;
    },
  },
];

function start(job: Job): Promise<void> {
  const status: Status = statuses.get(job.key) ?? { state: 'loading', running: false, done: Promise.resolve() };
  statuses.set(job.key, status);
  if (status.running) return status.done;

  status.running = true;
  status.done = job.run().then(
    meta => {
      status.state = 'ready';
      status.meta = meta;
    },
    err => {
      console.error(`[Loader] ${(err as Error).message}`);
      // Uma atualização que falha mantém os dados que já estavam carregados.
      if (status.state !== 'ready') status.state = 'failed';
    },
  ).finally(() => { status.running = false; });
  return status.done;
}

/** Carrega tudo em segundo plano, para o servidor responder ao initialize na hora. */
export async function loadAllData(): Promise<void> {
  await Promise.all(JOBS.map(start));
}

/** Verifica a cada 6 horas o que venceu ou falhou. Não mantém o processo vivo sozinho. */
export function scheduleRefreshes(): void {
  setInterval(() => {
    for (const job of JOBS) {
      const status = statuses.get(job.key);
      const upToDate = status?.state === 'ready' && (job.maxAgeMs === Infinity || isFresh(status.meta, job.maxAgeMs));
      if (!upToDate) void start(job);
    }
  }, CHECK_INTERVAL_MS).unref();
}

export function datasetStatus(key: DatasetKey): { state: Status['state']; meta?: DatasetMeta } {
  const { state = 'loading', meta } = statuses.get(key) ?? {};
  return { state, meta };
}

/** Espera a primeira carga por um tempo curto, para a consulta inicial não falhar à toa. */
export async function waitForDataset(key: DatasetKey, timeoutMs: number): Promise<Status['state']> {
  const status = statuses.get(key);
  if (status?.state === 'loading') {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([status.done, new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
    clearTimeout(timer);
  }
  return datasetStatus(key).state;
}
