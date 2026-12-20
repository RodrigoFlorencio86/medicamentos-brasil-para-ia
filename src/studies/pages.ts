/**
 * Páginas públicas dos estudos, servidas pelo próprio MCP em /estudos.
 * HTML pronto no servidor: sem script e sem nada carregado de outros sites.
 * Mostram só o que o conector já entrega (os arquivos de assets/estudos).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR, SERVER } from '../config.js';
import { studies, STUDY_NOTICE, type Study } from './store.js';
import { tables } from './table.js';

export const STUDIES_PATH = '/estudos';
/** Endereço público, usado nos links absolutos (canônico, sitemap e citação). */
export const PUBLIC_URL = 'https://mcp.gensearch.me';
const MCP_URL = `${PUBLIC_URL}/mcp`;
const LICENSE_URL = 'https://github.com/RodrigoFlorencio86/medicamentos-brasil-para-ia/blob/main/LICENSE-ESTUDOS.md';
const REPO_URL = 'https://github.com/RodrigoFlorencio86/medicamentos-brasil-para-ia';

/**
 * Fora dos buscadores, como no site da GenSearch Me: o relatório GLP-1 está com noindex lá.
 * A página continua aberta a quem tem o link.
 */
const NOINDEX = new Set(['canetas-glp-1-2026-12']);

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dateBR = (iso: string) => iso.split('-').reverse().join('/');
const pct = (value: number) => `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const int = (value: number) => value.toLocaleString('pt-BR');
const studyUrl = (s: Study) => `${PUBLIC_URL}${STUDIES_PATH}/${s.id}`;

const icon = `data:image/png;base64,${fs.readFileSync(path.join(ASSETS_DIR, 'icon-96.png')).toString('base64')}`;

const STYLE = `
:root{color-scheme:light;--ink:#1c2340;--muted:#5a6280;--brand:#20398a;--tint:#eef1fa;--line:#dfe3ef}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header,main,footer{max-width:52rem;margin:0 auto;padding:0 1.25rem}
header{padding-top:1.5rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem}
header a{color:var(--ink);text-decoration:none;font-weight:600}
.brand{display:inline-flex;align-items:center;gap:.6rem}
.brand img{width:36px;height:36px}
nav a{color:var(--brand);font-weight:500;font-size:.95rem}
a{color:var(--brand);text-underline-offset:.15em;overflow-wrap:anywhere}
h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.15;margin:2rem 0 .75rem;text-wrap:balance;letter-spacing:-.01em}
h2{font-size:1.3rem;line-height:1.3;margin:2.75rem 0 .75rem;text-wrap:balance}
h3{font-size:1.05rem;line-height:1.35;margin:0 0 .25rem}
p{margin:.75rem 0}
.lead{font-size:1.15rem;color:var(--muted);max-width:40rem}
.meta{color:var(--muted);font-size:.95rem}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:.75rem;list-style:none;padding:0;margin:1.75rem 0 0}
.tiles li{background:var(--tint);border-radius:10px;padding:1rem 1.1rem}
.big{display:block;font-size:2.2rem;line-height:1.1;font-weight:700;color:var(--brand);font-variant-numeric:tabular-nums}
.tiles b{display:block;font-weight:600;margin:.35rem 0}
small{display:block;color:var(--muted);font-size:.85rem;line-height:1.45}
figure{margin:0 0 2.5rem}
figure h3{font-size:1.1rem}
.bars{list-style:none;padding:0;margin:1rem 0 0;display:grid;gap:.55rem}
.bars li{display:grid;grid-template-columns:minmax(0,13rem) minmax(0,1fr) 4.5rem;gap:.15rem .9rem;align-items:center}
.track{height:1.1rem;border-left:1px solid var(--line)}
.track i{display:block;height:100%;min-width:2px;background:var(--brand);border-radius:0 4px 4px 0}
.num{text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.bars small{grid-column:2/-1}
figcaption{color:var(--muted);font-size:.9rem;margin-top:.9rem}
ul.limits{padding-left:1.2rem}
ul.limits li{margin:.4rem 0}
.box{border:1px solid var(--line);border-radius:10px;padding:1rem 1.2rem;margin:1rem 0}
.box p{margin:.4rem 0}
code{font-size:.92em;background:var(--tint);padding:.1em .35em;border-radius:4px;overflow-wrap:anywhere}
.list{list-style:none;padding:0;margin:1.5rem 0 0;display:grid;gap:1rem}
.list li{border:1px solid var(--line);border-radius:10px;padding:1.1rem 1.2rem}
.list h3 a{color:var(--ink);text-decoration:none}
.list h3 a:hover,.list h3 a:focus-visible{color:var(--brand);text-decoration:underline}
.list p{margin:.35rem 0;color:var(--muted)}
.list .hl{color:var(--ink)}
.list .hl strong{color:var(--brand)}
footer{margin-top:3.5rem;padding-block:1.5rem 3rem;border-top:1px solid var(--line);color:var(--muted);font-size:.92rem}
footer p{margin:.4rem 0}
a:focus-visible{outline:2px solid var(--brand);outline-offset:2px;border-radius:2px}
@media(max-width:40rem){
.bars li{grid-template-columns:minmax(0,1fr) auto}
.bars .track{grid-column:1/-1;grid-row:2;height:.85rem}
.bars small{grid-column:1/-1}
}`;

interface PageMeta {
  title: string;
  description: string;
  url: string;
  noindex?: boolean;
  jsonLd?: Record<string, unknown>;
}

function layout(meta: PageMeta, body: string): string {
  // "<" escapado: o JSON-LD não consegue fechar a tag de script.
  const ld = meta.jsonLd ? `\n<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>` : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(meta.title)}</title>
<meta name="description" content="${escapeHtml(meta.description)}">
<link rel="canonical" href="${meta.url}">${meta.noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="article">
<meta property="og:locale" content="pt_BR">
<meta property="og:site_name" content="GenSearch Me">
<meta property="og:title" content="${escapeHtml(meta.title)}">
<meta property="og:description" content="${escapeHtml(meta.description)}">
<meta property="og:url" content="${meta.url}">
<link rel="icon" href="${icon}">
<style>${STYLE}</style>${ld}
</head>
<body>
<header><a class="brand" href="${SERVER.WEBSITE}"><img src="${icon}" alt="" width="36" height="36">GenSearch Me</a><nav><a href="${STUDIES_PATH}">Todos os estudos</a></nav></header>
<main>
${body}
</main>
<footer>
<p>${escapeHtml(STUDY_NOTICE)} Conteúdo informativo: não é recomendação de tratamento e não substitui a consulta a um profissional de saúde.</p>
<p>Estudos sob a <a href="${LICENSE_URL}">licença CC BY-NC 4.0</a>, com o crédito. ${escapeHtml(SERVER.TITLE)} · <a href="${SERVER.PRIVACY_PATH}">Privacidade</a> · <a href="${SERVER.TERMS_PATH}">Termos de uso</a> · <a href="${REPO_URL}">Código aberto</a></p>
</footer>
</body>
</html>`;
}

const connectBox = (ask: string, what = 'Este estudo também está') => `<div class="box">
<p><strong>Na sua IA.</strong> ${what} no conector gratuito ${escapeHtml(SERVER.TITLE)}. Adicione o endereço <code>${MCP_URL}</code> como conector no Claude ou em outro aplicativo compatível com MCP e peça, por exemplo: “${escapeHtml(ask)}”.</p>
</div>`;

const method = (s: Study) =>
  `Coleta de ${dateBR(s.collectedAt)}: ${int(s.base.questions)} perguntas, ${int(s.base.models)} modelos de IA, ${int(s.base.repetitions)} ${s.base.repetitions === 1 ? 'repetição' : 'repetições'}, ${int(s.base.answers)} respostas.`;

function chartHtml(chart: Study['charts'][number]): string {
  const bars = chart.bars.map(b => `<li><span>${escapeHtml(b.label)}</span><span class="track" aria-hidden="true"><i style="width:${Math.min(100, b.percent)}%"></i></span><span class="num">${pct(b.percent)}</span><small>${escapeHtml(b.count)}</small></li>`).join('');
  return `<figure>
<h3>${escapeHtml(chart.title)}</h3>
<ul class="bars">${bars}</ul>
<figcaption>Base: ${escapeHtml(chart.base)}</figcaption>
</figure>`;
}

export function studyPage(s: Study): string {
  const lead = s.highlights[0];
  const description = `${s.summary} ${pct(lead.percent)} ${lead.label}.`;
  const citation = `“${s.title}”, GenSearch Me, coleta de ${dateBR(s.collectedAt)}, ${studyUrl(s)}. Licença CC BY-NC 4.0.`;
  const body = `<p class="meta"><a href="${STUDIES_PATH}">Estudos</a> · coleta de ${dateBR(s.collectedAt)}</p>
<h1>${escapeHtml(s.title)}</h1>
<p class="lead">${escapeHtml(s.summary)}</p>
<ul class="tiles">${s.highlights.map(h => `<li><span class="big">${pct(h.percent)}</span><b>${escapeHtml(h.label)}</b><small>${escapeHtml(h.base)}</small></li>`).join('')}</ul>
<h2>Como foi medido</h2>
<p>${method(s)} As mesmas perguntas foram feitas a cada modelo, e as respostas foram analisadas para ver quais nomes e avisos aparecem.</p>
<h2>Resultados</h2>
${s.charts.map(chartHtml).join('\n')}
<h2>Limites</h2>
<ul class="limits">${s.limits.map(l => `<li>${escapeHtml(l)}</li>`).join('')}<li>${escapeHtml(STUDY_NOTICE)}</li></ul>
${s.url ? `<p>Leia o <a href="${s.url}">relatório completo no site da GenSearch Me</a>.</p>` : ''}
${connectBox(tables.has(s.id) ? `cruze o estudo ${s.id} por modelo de IA` : `abra o estudo ${s.id}`)}
<h2>Como citar</h2>
<p>${escapeHtml(citation)}</p>
<p class="meta">Uso livre com o crédito, sem fins comerciais. Usos comerciais pedem autorização: veja a <a href="${LICENSE_URL}">licença dos estudos</a>.</p>`;
  return layout({
    title: `${s.title} | GenSearch Me`,
    description,
    url: studyUrl(s),
    noindex: NOINDEX.has(s.id),
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: s.title,
      description,
      url: studyUrl(s),
      inLanguage: 'pt-BR',
      dateCreated: s.collectedAt,
      keywords: [...s.molecules, ...s.keywords, 'respostas de IA', 'saúde', 'Brasil'],
      license: 'https://creativecommons.org/licenses/by-nc/4.0/',
      creator: { '@type': 'Organization', name: 'GenSearch Me', url: SERVER.WEBSITE },
      measurementTechnique: method(s),
    },
  }, body);
}

export function studiesIndexPage(): string {
  const answers = studies.reduce((sum, s) => sum + s.base.answers, 0);
  const items = studies.map(s => {
    const h = s.highlights[0];
    return `<li><h3><a href="${STUDIES_PATH}/${s.id}">${escapeHtml(s.title)}</a></h3>
<p>${escapeHtml(s.summary)}</p>
<p class="hl"><strong>${pct(h.percent)}</strong> ${escapeHtml(h.label)}.</p>
<p><small>Coleta de ${dateBR(s.collectedAt)} · ${int(s.base.answers)} respostas de ${int(s.base.models)} modelos</small></p></li>`;
  }).join('\n');
  const body = `<h1>O que as IAs respondem sobre saúde no Brasil</h1>
<p class="lead">Estudos da GenSearch Me: fazemos as mesmas perguntas a dezenas de modelos de IA e medimos quais marcas, laboratórios, fontes e avisos aparecem nas respostas.</p>
<p class="meta">${studies.length} estudos, ${int(answers)} respostas analisadas.</p>
${connectBox('quais estudos falam de dipirona?', 'Todos os estudos também estão')}
<ul class="list">
${items}
</ul>`;
  return layout({
    title: 'Estudos sobre respostas de IA em saúde | GenSearch Me',
    description: `${studies.length} estudos da GenSearch Me sobre o que modelos de IA respondem a perguntas de saúde no Brasil: marcas, laboratórios, fontes e avisos citados.`,
    url: `${PUBLIC_URL}${STUDIES_PATH}`,
  }, body);
}

export function notFoundPage(): string {
  return layout({ title: 'Estudo não encontrado | GenSearch Me', description: 'Estudo não encontrado.', url: `${PUBLIC_URL}${STUDIES_PATH}`, noindex: true },
    `<h1>Estudo não encontrado</h1><p>O endereço pode ter mudado. Veja <a href="${STUDIES_PATH}">todos os estudos</a>.</p>`);
}

export function sitemapXml(): string {
  const urls = [
    { loc: `${PUBLIC_URL}${STUDIES_PATH}`, lastmod: studies[0]?.collectedAt },
    ...studies.filter(s => !NOINDEX.has(s.id)).map(s => ({ loc: studyUrl(s), lastmod: s.collectedAt })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `<url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;
}

export const ROBOTS_TXT = `User-agent: *
Allow: /
Disallow: /mcp

Sitemap: ${PUBLIC_URL}/sitemap.xml
`;

/** Página pronta para cada rota, montada uma vez: os estudos só mudam com uma versão nova. */
interface Page { status: number; type: string; body: string }
/** Só as rotas que existem: um endereço inventado não ocupa memória. */
const built = new Map<string, Page>();

export function studyRoute(route: string): Page | undefined {
  const clean = route.replace(/\/$/, '') || '/';
  const cached = built.get(clean);
  if (cached) return cached;
  const page = buildRoute(clean);
  if (page?.status === 200) built.set(clean, page);
  return page;
}

function buildRoute(clean: string): Page | undefined {
  if (clean === '/robots.txt') return { status: 200, type: 'text/plain; charset=utf-8', body: ROBOTS_TXT };
  if (clean === '/sitemap.xml') return { status: 200, type: 'application/xml; charset=utf-8', body: sitemapXml() };
  if (clean === STUDIES_PATH) return { status: 200, type: 'text/html; charset=utf-8', body: studiesIndexPage() };
  if (!clean.startsWith(`${STUDIES_PATH}/`)) return undefined;
  const study = studies.find(s => s.id === clean.slice(STUDIES_PATH.length + 1).toLowerCase());
  return study
    ? { status: 200, type: 'text/html; charset=utf-8', body: studyPage(study) }
    : { status: 404, type: 'text/html; charset=utf-8', body: notFoundPage() };
}
