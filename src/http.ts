#!/usr/bin/env node
/**
 * Versão remota: MCP por Streamable HTTP, sem sessão e sem login, porque só há
 * dados públicos. As variáveis de ambiente estão em .env.example.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SERVER } from './config.js';
import { datasetStatus, loadAllData, scheduleRefreshes, type DatasetKey } from './data/loader.js';
import { policyPage, type PolicyDoc } from './privacy.js';
import { RateLimiter } from './rate-limit.js';
import { createServer } from './server.js';
import { STUDIES_PATH, studyRoute } from './studies/pages.js';

const MAX_BODY_BYTES = 64 * 1024;
const DATASETS: DatasetKey[] = ['medications', 'prices', 'cannabis', 'supplements', 'cid10'];
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? 'https://claude.ai,https://claude.com,https://www.gensearch.me,https://gensearch.me')
    .split(',').map(o => o.trim()).filter(Boolean),
);

/** Cabeçalho com o IP real. Só configure atrás de um proxy que o sobrescreva, como o Cloudflare. */
const CLIENT_IP_HEADER = process.env.CLIENT_IP_HEADER?.toLowerCase();

export interface RateLimits {
  perClient: number;
  overall: number;
}

/** Um valor vazio ou inválido cai no padrão, para um erro de digitação não desligar o limite. */
function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

const DEFAULT_LIMITS: RateLimits = {
  perClient: positiveInt(process.env.RATE_LIMIT_PER_CLIENT, 300),
  overall: positiveInt(process.env.RATE_LIMIT_TOTAL, 1200),
};

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly headers: http.OutgoingHttpHeaders = {}) {
    super(message);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(body));
}

const rpcError = (message: string) => ({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Requisição grande demais');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

/** Navegadores mandam Origin. Só os conhecidos passam, para um site qualquer não usar um servidor local. */
function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  return ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function clientIp(req: http.IncomingMessage): string {
  const header = CLIENT_IP_HEADER ? req.headers[CLIENT_IP_HEADER] : undefined;
  return (Array.isArray(header) ? header[0] : header) ?? req.socket.remoteAddress ?? 'desconhecido';
}

async function handleMcp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!originAllowed(req.headers.origin)) throw new HttpError(403, 'Origem não permitida');
  if (req.method !== 'POST') {
    sendJson(res, 405, rpcError('Use POST'), { Allow: 'POST' });
    return;
  }
  const body = await readJson(req);
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

function health() {
  const datasets = Object.fromEntries(DATASETS.map(key => {
    const { state, meta } = datasetStatus(key);
    return [key, { state, origin: meta?.origin, dataDate: meta?.dataDate }];
  }));
  return { name: SERVER.NAME, version: SERVER.VERSION, ready: DATASETS.every(k => datasetStatus(k).state === 'ready'), datasets };
}

const POLICY_ROUTES: Record<string, PolicyDoc> = { [SERVER.PRIVACY_PATH]: 'privacidade', [SERVER.TERMS_PATH]: 'termos' };
const policyHtml: Partial<Record<PolicyDoc, string>> = {};

function sendPolicyPage(doc: PolicyDoc, req: http.IncomingMessage, res: http.ServerResponse): void {
  const html = policyHtml[doc] ??= policyPage(doc);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    // no-transform: sem ele, o Cloudflare troca o e-mail de contato por um script.
    'Cache-Control': 'public, max-age=300, no-transform',
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(req.method === 'HEAD' ? undefined : html);
}

function sendPage(page: NonNullable<ReturnType<typeof studyRoute>>, req: http.IncomingMessage, res: http.ServerResponse): void {
  res.writeHead(page.status, {
    'Content-Type': page.type,
    'Content-Length': Buffer.byteLength(page.body),
    'Cache-Control': 'public, max-age=300, no-transform',
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  res.end(req.method === 'HEAD' ? undefined : page.body);
}

export function createHttpServer(limits: RateLimits = DEFAULT_LIMITS): http.Server {
  const limiter = new RateLimiter(limits.perClient, limits.overall);
  const server = http.createServer((req, res) => {
    const route = (req.url ?? '/').split('?')[0];
    const run = async () => {
      if (route === '/mcp') {
        const retryAfter = limiter.check(clientIp(req));
        if (retryAfter > 0) throw new HttpError(429, `Muitas consultas. Tente de novo em ${retryAfter} s.`, { 'Retry-After': retryAfter });
        return handleMcp(req, res);
      }
      if (req.method === 'GET' && route === '/health') return sendJson(res, 200, health());
      if (req.method === 'GET' && route === '/') {
        return sendJson(res, 200, { name: SERVER.TITLE, description: SERVER.DESCRIPTION, mcp: '/mcp', website: SERVER.WEBSITE, studies: STUDIES_PATH, privacy: SERVER.PRIVACY_PATH, terms: SERVER.TERMS_PATH });
      }
      const page = (req.method === 'GET' || req.method === 'HEAD') && studyRoute(route);
      if (page) return sendPage(page, req, res);
      const policy = POLICY_ROUTES[route.replace(/\/$/, '')];
      if (policy && (req.method === 'GET' || req.method === 'HEAD')) return sendPolicyPage(policy, req, res);
      return sendJson(res, 404, { error: 'Não encontrado' });
    };
    run().catch((err: Error) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[HTTP]', err);
      if (res.headersSent) res.end();
      else sendJson(res, status, rpcError(status === 500 ? 'Erro interno' : err.message), {
        Connection: 'close',
        ...(err instanceof HttpError ? err.headers : {}),
      });
    });
  });
  server.requestTimeout = 30_000;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  createHttpServer().listen(port, host, () => console.error(`[HTTP] ${SERVER.TITLE} v${SERVER.VERSION} em http://${host}:${port}/mcp`));
  void loadAllData();
  scheduleRefreshes();
}
