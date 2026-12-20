import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR, ROOT, SERVER } from './config.js';

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const link = (href: string, label: string) => `<a href="${href}">${label}</a>`;

/** Negrito, código, links e e-mails. O texto já chega escapado. */
function inline(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<]+)|([\w.+-]+@[\w-]+\.[\w.-]+\w)/g,
      (_, label, href, url, email) => href ? link(href, label) : url ? link(url, url) : link(`mailto:${email}`, email));
}

const cells = (row: string) => row.replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));

function table(lines: string[]): string {
  const head = cells(lines[0]);
  const rows = lines.slice(2).map(line =>
    `<tr>${cells(line).map((c, i) => `<td data-label="${head[i]}">${c}</td>`).join('')}</tr>`);
  return `<table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** Só o Markdown que docs/privacidade.md e docs/termos.md usam: títulos, parágrafos, listas e tabelas. */
export function markdownToHtml(markdown: string): string {
  return markdown.trim().split(/\r?\n\s*\r?\n/).map(block => {
    const lines = block.split(/\r?\n/);
    const heading = /^(#{1,3}) (.+)$/.exec(block);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (lines[0].startsWith('|')) return table(lines);
    if (lines.every(l => l.startsWith('- '))) return `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('\n');
}

const STYLE = `
:root{color-scheme:light;--ink:#1c2340;--muted:#5a6280;--brand:#20398a;--line:#dfe3ef}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font:17px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header,main,footer{max-width:46rem;margin:0 auto;padding:0 1.25rem}
header{padding-top:1.75rem}
header a{display:inline-flex;align-items:center;gap:.6rem;color:var(--ink);font-weight:600;text-decoration:none}
header img{width:36px;height:36px}
h1{font-size:clamp(1.6rem,5vw,2.2rem);line-height:1.2;margin:1.75rem 0 .75rem;text-wrap:balance}
h2{font-size:1.25rem;line-height:1.3;margin:2.5rem 0 .5rem}
a{color:var(--brand);text-underline-offset:.15em;overflow-wrap:anywhere}
li{margin:.4rem 0}
ul{padding-left:1.2rem}
code{font-size:.92em;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;margin:1rem 0;font-size:.94rem;line-height:1.5}
th,td{text-align:left;vertical-align:top;padding:.7rem .9rem .7rem 0;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:600}
td:first-child{width:38%}
footer{margin-top:3rem;padding-block:1.5rem 3rem;color:var(--muted);font-size:.94rem}
@media(max-width:38rem){
thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
tr,td,td:first-child{display:block;width:auto}
tr{border-bottom:1px solid var(--line);padding:.8rem 0}
td{border:0;padding:.2rem 0}
td::before{content:attr(data-label);display:block;color:var(--muted);font-size:.85rem;font-weight:600}
}`;

const DESCRIPTIONS = {
  privacidade: `Como o conector ${SERVER.TITLE} trata os dados de quem o usa.`,
  termos: `O que é permitido ao usar o servidor do conector ${SERVER.TITLE}.`,
};
export type PolicyDoc = keyof typeof DESCRIPTIONS;

/** Página da política ou dos termos, feita a partir de docs/<doc>.md. Não carrega nada de outros sites. */
export function policyPage(doc: PolicyDoc): string {
  const markdown = fs.readFileSync(path.join(ROOT, 'docs', `${doc}.md`), 'utf8');
  const title = /^# (.+)$/m.exec(markdown)?.[1] ?? SERVER.TITLE;
  const icon = `data:image/png;base64,${fs.readFileSync(path.join(ASSETS_DIR, 'icon-96.png')).toString('base64')}`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(DESCRIPTIONS[doc])}">
<link rel="icon" href="${icon}">
<style>${STYLE}</style>
</head>
<body>
<header><a href="${SERVER.WEBSITE}"><img src="${icon}" alt="" width="36" height="36">GenSearch Me</a></header>
<main>
${markdownToHtml(markdown)}
</main>
<footer>${escapeHtml(SERVER.TITLE)} · <a href="${SERVER.PRIVACY_PATH}">Privacidade</a> · <a href="${SERVER.TERMS_PATH}">Termos de uso</a></footer>
</body>
</html>`;
}
