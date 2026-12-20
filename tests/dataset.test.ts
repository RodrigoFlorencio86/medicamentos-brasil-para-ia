import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const dir = vi.hoisted(() => `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/mcp-saude-br-test-${process.pid}`);
vi.mock('../src/config.js', () => ({ DATA_DIR: `${dir}/data`, ASSETS_DIR: `${dir}/assets`, RELEASE_BASE: 'https://release.test' }));

const { loadDataset, WEEK_MS } = await import('../src/data/dataset.js');

const spec = {
  file: 'x.csv',
  label: 'teste',
  sourceUrls: ['https://oficial.test/dados/x.csv', 'https://oficial.test/x.csv'],
  minCount: 2,
  maxAgeMs: WEEK_MS,
  parse: (data: Buffer) => data.toString().split('\n').filter(Boolean),
};

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const routes = new Map<string, () => Response>();

function saveCache(content: string, fetchedDaysAgo: number) {
  fs.mkdirSync(`${dir}/data`, { recursive: true });
  fs.writeFileSync(`${dir}/data/x.csv`, content);
  fs.writeFileSync(`${dir}/data/x.csv.meta.json`, JSON.stringify({ origin: 'official', dataDate: daysAgo(fetchedDaysAgo), fetchedAt: daysAgo(fetchedDaysAgo) }));
}

function saveSnapshot(content: string, dataDaysAgo: number) {
  fs.mkdirSync(`${dir}/assets`, { recursive: true });
  fs.writeFileSync(`${dir}/assets/x.csv.gz`, zlib.gzipSync(content));
  fs.writeFileSync(`${dir}/assets/manifest.json`, JSON.stringify({ generatedAt: daysAgo(dataDaysAgo), datasets: [{ file: 'x.csv.gz', dataDate: daysAgo(dataDaysAgo) }] }));
}

beforeEach(() => {
  expect(path.resolve(dir).startsWith(path.resolve(os.tmpdir()))).toBe(true);
  fs.rmSync(dir, { recursive: true, force: true });
  routes.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => routes.get(url)?.() ?? new Response('', { status: 404 }));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('loadDataset', () => {
  it('tenta o segundo endereço oficial quando o primeiro sai do ar e guarda a data do arquivo', async () => {
    routes.set('https://oficial.test/x.csv', () => new Response('a\nb\na\n', { headers: { 'last-modified': 'Fri, 18 Dec 2026 16:20:22 GMT' } }));
    const { items, meta } = await loadDataset(spec);
    expect(items).toEqual(['a', 'b']);
    expect(meta).toMatchObject({ origin: 'official', dataDate: '2026-12-18T16:20:22.000Z' });
    expect(fs.existsSync(`${dir}/data/x.csv`)).toBe(true);
  });

  it('usa a release recente e recusa a antiga', async () => {
    const release = (age: number) => {
      routes.set('https://release.test/manifest.json', () => Response.json({ generatedAt: daysAgo(age), datasets: [{ file: 'x.csv.gz', dataDate: daysAgo(age) }] }));
      routes.set('https://release.test/x.csv.gz', () => new Response(zlib.gzipSync('r1\nr2')));
      routes.set('https://oficial.test/dados/x.csv', () => new Response('o1\no2'));
    };
    release(2);
    expect((await loadDataset(spec)).items).toEqual(['r1', 'r2']);
    fs.rmSync(`${dir}/data`, { recursive: true });
    release(200);
    expect((await loadDataset(spec)).items).toEqual(['o1', 'o2']);
  });

  it('não troca um cache bom por um arquivo oficial incompleto', async () => {
    saveCache('c1\nc2\nc3', 30);
    routes.set('https://oficial.test/dados/x.csv', () => new Response('so-uma-linha'));
    expect((await loadDataset(spec)).items).toEqual(['c1', 'c2', 'c3']);
    expect(fs.readFileSync(`${dir}/data/x.csv`, 'utf8')).toBe('c1\nc2\nc3');
  });

  it('sem internet, escolhe a cópia mais nova entre cache e pacote', async () => {
    saveCache('c1\nc2', 30);
    saveSnapshot('s1\ns2', 5);
    const loaded = await loadDataset(spec);
    expect([loaded.items, loaded.meta.origin]).toEqual([['s1', 's2'], 'snapshot']);
  });

  it('não acessa a rede com cache recente', async () => {
    saveCache('c1\nc2', 1);
    vi.stubGlobal('fetch', () => { throw new Error('não deveria acessar a rede'); });
    expect((await loadDataset(spec)).items).toEqual(['c1', 'c2']);
  });
});
