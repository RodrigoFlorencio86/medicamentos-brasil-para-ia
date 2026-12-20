import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHttpServer } from '../src/http.js';
import { markdownToHtml } from '../src/privacy.js';
import { RateLimiter } from '../src/rate-limit.js';

const server = createHttpServer();
let base: string;

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise(resolve => server.close(resolve)));

const post = (body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } });
const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

describe('servidor remoto', () => {
  it('atende um cliente MCP e se apresenta como GenSearch Me', async () => {
    const client = new Client({ name: 'teste', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    expect(client.getServerVersion()).toMatchObject({ title: 'Saúde Brasil por GenSearch Me', websiteUrl: 'https://www.gensearch.me' });

    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.name.length).toBeLessThanOrEqual(64);
      expect(tool.inputSchema.type).toBe('object');
    }
    expect(new Set(tools.map(t => t.name)).size).toBe(tools.length);

    const study = await client.callTool({ name: 'get_ai_answer_study', arguments: { study_id: 'canetas-glp-1-2026-12' } });
    expect(JSON.stringify(study.content)).toContain('78,7%');
    expect(study.structuredContent).toMatchObject({ id: 'canetas-glp-1-2026-12', source: 'GenSearch Me' });

    const uri = (tools.find(t => t.name === 'get_ai_answer_study')?._meta as { ui: { resourceUri: string } }).ui.resourceUri;
    expect((await client.listResources()).resources.map(r => r.uri)).toEqual([uri]);
    const [card] = (await client.readResource({ uri })).contents as Array<{ mimeType: string; text: string }>;
    expect(card.mimeType).toBe('text/html;profile=mcp-app');
    expect(card.text).not.toMatch(/\{\{|(src|href)="http|innerHTML/);
    await expect(client.readResource({ uri: 'ui://outro' })).rejects.toThrow(/desconhecido/);

    const invalid = await client.callTool({ name: 'get_bula', arguments: { medication_name: 'x' } });
    expect(invalid.isError).toBe(true);
    await expect(client.callTool({ name: 'nao_existe', arguments: {} })).rejects.toThrow(/desconhecida/);
    await client.close();
  });

  it('recusa origem desconhecida e aceita as conhecidas', async () => {
    expect((await post(listTools, { Origin: 'https://site-qualquer.com' })).status).toBe(403);
    expect((await post(listTools, { Origin: 'http://localhost.site-qualquer.com' })).status).toBe(403);
    expect((await post(listTools, { Origin: 'https://claude.ai' })).status).toBe(200);
  });

  it('recusa método, corpo e rota inválidos sem derrubar o servidor', async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await post('{quebrado')).status).toBe(400);
    expect((await post(JSON.stringify({ x: 'a'.repeat(70_000) }))).status).toBe(413);
    expect((await fetch(`${base}/.well-known/oauth-protected-resource`)).status).toBe(404);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});

describe('política de privacidade', () => {
  it('publica o texto inteiro em HTML, com contato e sem marcação sobrando', async () => {
    const res = await fetch(`${base}/privacidade`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toContain('no-transform');
    const html = await res.text();
    expect(html).toContain('<h1>Política de privacidade do Saúde Brasil por GenSearch Me</h1>');
    expect(html).toContain('CNPJ 54.664.000/0001-15');
    expect(html).toContain('<a href="mailto:rodrigo@gensearch.me">');
    expect(html).toContain('<a href="https://www.cloudflare.com/privacypolicy/">política da Cloudflare</a>');
    expect(html.match(/<tbody>.*<\/tbody>/s)?.[0].match(/<tr>/g)).toHaveLength(5);
    expect(html.replace(/<style>.*<\/style>/s, '')).not.toMatch(/\*\*|^#|`|\|---|\[[^\]]+\]\(/m);
    expect(html).not.toMatch(/<script|src="http/);
    expect((await fetch(`${base}/privacidade/`, { method: 'HEAD' })).status).toBe(200);
    expect((await fetch(`${base}/privacidade`, { method: 'POST' })).status).toBe(404);
  });

  it('publica os termos de uso, com link para a privacidade e a licença dos estudos', async () => {
    const res = await fetch(`${base}/termos`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h1>Termos de uso do Saúde Brasil por GenSearch Me</h1>');
    expect(html).toContain('href="https://mcp.gensearch.me/privacidade"');
    expect(html).toContain('/LICENSE-ESTUDOS.md">licença deles</a>');
    expect(html.replace(/<style>.*<\/style>/s, '')).not.toMatch(/\*\*|^#|`|\[[^\]]+\]\(/m);
    expect(await (await fetch(`${base}/`)).json()).toMatchObject({ privacy: '/privacidade', terms: '/termos' });
  });

  it('escapa HTML que apareça no texto', () => {
    expect(markdownToHtml('a <script>x</script> **b**')).toBe('<p>a &lt;script&gt;x&lt;/script&gt; <strong>b</strong></p>');
  });
});

describe('limite de uso', () => {
  it('conta por cliente e no total, e libera no minuto seguinte', () => {
    const limiter = new RateLimiter(2, 3);
    expect([limiter.check('a', 100_000), limiter.check('a', 100_000)]).toEqual([0, 0]);
    expect(limiter.check('a', 110_000)).toBe(50);
    expect(limiter.check('b', 110_000)).toBe(0);
    expect(limiter.check('c', 110_000)).toBe(50);
    expect(limiter.check('a', 160_000)).toBe(0);
  });

  it('responde 429 com Retry-After e mantém o /health no ar', async () => {
    const limited = createHttpServer({ perClient: 1, overall: 10 });
    await new Promise<void>(resolve => limited.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(limited.address() as AddressInfo).port}`;
    const call = () => fetch(`${url}/mcp`, { method: 'POST', body: listTools, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' } });
    expect((await call()).status).toBe(200);
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await fetch(`${url}/health`)).status).toBe(200);
    await new Promise(resolve => limited.close(resolve));
  });
});

describe('páginas públicas dos estudos', () => {
  it('lista todos os estudos com link para cada um, sem script nem recurso de fora', async () => {
    const res = await fetch(`${base}/estudos`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    const { studies } = await import('../src/studies/store.js');
    for (const s of studies) expect(html).toContain(`href="/estudos/${s.id}"`);
    expect(html).toContain('https://mcp.gensearch.me/mcp');
    expect(html).not.toMatch(/<script(?! type="application\/ld\+json")|src="http|href="http[^"]*\.css/);
    expect((await fetch(`${base}/estudos/`, { method: 'HEAD' })).status).toBe(200);
    expect(await (await fetch(`${base}/`)).json()).toMatchObject({ studies: '/estudos' });
  });

  it('mostra o estudo com destaques, gráficos, limites, citação e dados para buscadores', async () => {
    const html = await (await fetch(`${base}/estudos/dipirona-2026-11`)).text();
    expect(html).toContain('<h1>Dipirona nas respostas das IAs</h1>');
    expect(html).toContain('<span class="num">58,3%</span>');
    expect(html).toContain('Mede o que as IAs respondem. Não avalia nem recomenda medicamentos.');
    expect(html).toContain('“Dipirona nas respostas das IAs”, GenSearch Me, coleta de 29/11/2026, https://mcp.gensearch.me/estudos/dipirona-2026-11. Licença CC BY-NC 4.0.');
    expect(html).toContain('<link rel="canonical" href="https://mcp.gensearch.me/estudos/dipirona-2026-11">');
    expect(html).toContain('"@type":"Dataset"');
    expect(html).not.toContain('noindex');
  });

  it('deixa o estudo GLP-1 fora dos buscadores, como no site, e fora do sitemap', async () => {
    expect(await (await fetch(`${base}/estudos/canetas-glp-1-2026-12`)).text()).toContain('<meta name="robots" content="noindex">');
    const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
    expect(sitemap).toContain('<loc>https://mcp.gensearch.me/estudos/dipirona-2026-11</loc>');
    expect(sitemap).not.toContain('canetas-glp-1');
    const robots = await (await fetch(`${base}/robots.txt`)).text();
    expect(robots).toContain('Disallow: /mcp');
    expect(robots).toContain('Sitemap: https://mcp.gensearch.me/sitemap.xml');
  });

  it('responde 404 em página, sem guardar o endereço inventado', async () => {
    const res = await fetch(`${base}/estudos/nao-existe<script>`);
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('Estudo não encontrado');
    expect(html).not.toContain('<script>');
    expect((await fetch(`${base}/estudos`, { method: 'POST' })).status).toBe(404);
  });
});
