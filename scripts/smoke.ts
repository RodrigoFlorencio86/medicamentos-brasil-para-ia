/**
 * Chama todas as ferramentas com os dados reais, pelo caminho local (stdio) e
 * pelo remoto (HTTP), e confere se as respostas são iguais e fazem sentido.
 *
 *   npm run build && npm run smoke [-- --verbose]
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const CASES: Array<[tool: string, args: Record<string, unknown>, expected: RegExp]> = [
  ['search_medications', { query: 'ozempic' }, /OZEMPIC[\s\S]*semaglutida/i],
  ['search_medications', { query: 'losartana potássica', type: 'GENERICO', active_only: true, limit: 3 }, /3 de \d+[\s\S]*Genérico/],
  ['search_medications', { query: 'dipirona', active_only: true, limit: 100, offset: 100 }, /Itens 101 a \d+ de \d+[\s\S]*\n\n101\. /],
  ['check_medication_list', { items: ['Ozempic', 'dipirona', '1.1766.0036.001-1', 'nome que não existe'] }, /3 de 4[\s\S]*\| Ozempic \| nome \|[\s\S]*Sem resultado com essa grafia:\*\* nome que não existe/],
  ['get_medication_details', { name: 'ozempic' }, /Ativo[\s\S]*PMC/],
  ['get_medication_details', { registration_number: '117660036' }, /OZEMPIC/],
  ['get_bula', { medication_name: 'dipirona sódica' }, /consultas\.anvisa\.gov\.br/],
  // Com BULAS_DIR, traz o texto com o aviso; sem a pasta, só o endereço oficial.
  ['get_bula', { medication_name: 'losartana', section: 'contraindicacoes' }, /pergunte à pessoa qual é o produto dela|não está disponível|Não há texto extraído/],
  ['get_bula', { medication_name: 'eliquis', section: 'interacoes' }, /(nem a consulta com um médico[\s\S]*Consulte sempre o arquivo original|ainda não está disponível)[\s\S]*consultas\.anvisa\.gov\.br|consultas\.anvisa\.gov\.br[\s\S]*ainda não está disponível/],
  ['list_manufacturers', { filter: 'eurofarma' }, /EUROFARMA/i],
  ['get_manufacturer_medications', { manufacturer_name: 'eurofarma', limit: 5 }, /5 de \d+/],
  ['get_manufacturer_medications', { manufacturer_name: 'eurofarma', active_only: true, limit: 100, offset: 100 }, /Itens 101 a 200 de \d+(?![\s\S]*Inativo)/],
  ['list_generic_medications', { active_ingredient: 'metformina', limit: 5 }, /metformina/i],
  ['search_by_active_ingredient', { ingredient_name: 'semaglutida' }, /OZIVY/],
  ['check_price', { medication_name: 'metformina', presentation: '500 mg', limit: 2 }, /PMC[\s\S]*18%: R\$/],
  ['check_price', { medication_name: 'ozempic', icms_rate: '18' }, /18%: R\$/],
  ['check_anvisa_registration', { registration_number: '1.1766.0036.001-1' }, /OZEMPIC/],
  ['list_therapeutic_classes', { limit: 5 }, /5 de \d+/],
  ['search_by_cid', { query: 'diabetes' }, /E1[0-4]/],
  ['get_cid_info', { code_or_name: 'E11' }, /E11\.0/],
  ['search_cannabis_products', { active_only: true, limit: 3 }, /canabidiol/i],
  ['list_cannabis_manufacturers', {}, /empresa\(s\)/],
  ['search_supplements', { query: 'creatina', limit: 3 }, /creatina/i],
  ['get_supplement_details', { name: 'creatina' }, /Fabricante/],
  ['list_supplement_manufacturers', { limit: 3 }, /3 de \d+/],
  ['list_ai_answer_studies', {}, /canetas-glp-1-2026-12/],
  ['search_ai_answer_studies', { query: 'Ozempic' }, /78,2%/],
  ['search_ai_answer_studies', { query: 'semaglutida' }, /Trata de: semaglutida/],
  ['search_ai_answer_studies', { query: 'Novo Nordisk' }, /registro ativo/],
  ['search_ai_answer_studies', { query: 'losartana' }, /Nenhum estudo publicado/],
  ['get_ai_answer_study', { study_id: 'canetas-glp-1-2026-12' }, /gensearch\.me\/report/],
  ['compare_ai_answer_study', { study_id: 'canetas-glp-1-2026-12' }, /\*\*Total\*\* \| 1\.200 \| 78,2%/],
  ['compare_ai_answer_study', { study_id: 'canetas-glp-1-2026-12', group_by: 'model', names: ['Ozempic'], provider: 'OpenAI' }, /GPT-4\.1/],
];

const verbose = process.argv.includes('--verbose');
const port = 38_000 + Math.floor(Math.random() * 1000);
const child = spawn(process.execPath, ['dist/http.js'], {
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'ignore', 'inherit'],
});

async function connect(transport: ConstructorParameters<typeof StdioClientTransport>[0] | URL): Promise<Client> {
  const client = new Client({ name: 'smoke', version: '1' });
  await client.connect(transport instanceof URL ? new StreamableHTTPClientTransport(transport) : new StdioClientTransport(transport));
  return client;
}

async function waitReady(): Promise<void> {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`servidor HTTP saiu com código ${child.exitCode}`);
    const health = await fetch(`http://127.0.0.1:${port}/health`).then(r => r.json() as Promise<{ ready: boolean }>, () => undefined);
    if (health?.ready) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('os dados não carregaram a tempo');
}

let failures = 0;
try {
  const startedAt = Date.now();
  await waitReady();
  console.log(`Dados prontos em ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  // O HTTP carrega primeiro e deixa o cache que o stdio reaproveita.
  const remote = await connect(new URL(`http://127.0.0.1:${port}/mcp`));
  const local = await connect({ command: process.execPath, args: ['dist/index.js'], stderr: 'ignore', env: { ...process.env } as Record<string, string> });

  const { tools } = await remote.listTools();
  const untested = tools.filter(t => !CASES.some(([name]) => name === t.name)).map(t => t.name);
  if (untested.length > 0) { failures++; console.log(`SEM TESTE: ${untested.join(', ')}`); }

  for (const [name, args, expected] of CASES) {
    const read = async (client: Client) => {
      const t = performance.now();
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as Array<{ text: string }>)[0].text;
      return { text, ok: !result.isError && expected.test(text), ms: performance.now() - t };
    };
    const a = await read(remote);
    const b = await read(local);
    const ok = a.ok && b.ok && a.text === b.text;
    if (!ok) failures++;
    console.log(`${ok ? 'OK   ' : 'FALHA'} ${name} ${JSON.stringify(args)} (HTTP ${a.ms.toFixed(0)} ms, ${a.text.length} caracteres)`);
    if (verbose || !ok) console.log(a.text.slice(0, 900).replace(/^/gm, '      '), ok ? '' : `\n--- stdio ---\n${b.text.slice(0, 400)}`);
  }
  await Promise.all([remote.close(), local.close()]);
} finally {
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
}
console.log(failures === 0 ? 'Todas as ferramentas passaram.' : `${failures} falha(s).`);
process.exitCode = failures === 0 ? 0 : 1;
