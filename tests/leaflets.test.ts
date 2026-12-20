import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bulas-'));
process.env.BULAS_DIR = DIR;
const { callTool } = await import('../src/tools.js');
const { splitSections } = await import('../src/data/leaflets.js');
const { leafletUse } = await import('../src/data/leaflet-routes.js');
const { priceStore } = await import('../src/data/price-store.js');

const COLUMNS = 'arquivo_md;arquivo_pdf;sha256;registro;nome;principio_ativo;empresa;tipo;expediente;data_anvisa;atual;caracteres;situacao;extraido_em;markitdown';
const LONG = 'Este texto descreve com detalhes o uso do medicamento junto com outros produtos.\n';

const PROFESSIONAL = `1. INDICAÇÕES
Este medicamento é indicado para o alívio da dor (ver item 6.
INTERAÇÕES MEDICAMENTOSAS). No entanto, siga a orientação do médico responsável.
4.CONTRAINDICAÇÕES
Não use em caso de alergia a qualquer componente da fórmula deste produto.
6. INTERAÇÕES
MEDICAMENTOSAS
Não são conhecidas interações relevantes.
• REAÇÕES ADVERSAS
Subtítulo sem número, que continua dentro da mesma seção de interações.
8. POSOLOGIA E MODO DE USAR
${LONG.repeat(400)}9. REAÇÕES ADVERSAS
Podem ocorrer náusea e tontura, em geral leves e passageiras, nos primeiros dias.
III) DIZERES LEGAIS
Registro e fabricante.
Histórico de Alteração da Bula
6. INTERAÇÕES MEDICAMENTOSAS
de texto de bula conforme a norma vigente, com apresentações em comprimidos revestidos e xarope
`;
const PATIENT = `3. QUANDO NÃO DEVO USAR ESTE MEDICAMENTO?
Você não deve usar se tiver alergia a qualquer componente da fórmula.
4. O QUE DEVO SABER ANTES DE USAR ESTE MEDICAMENTO?
Avise o médico se tiver problemas no fígado ou nos rins antes de começar.
INTERAÇÕES MEDICAMENTOSAS
Evite tomar junto com anticoagulantes sem falar com o médico antes.
5. ONDE, COMO E POR QUANTO TEMPO POSSO GUARDAR ESTE MEDICAMENTO?
Guarde em temperatura ambiente, protegido da luz e da umidade.
`;

interface Row { registration: string; name: string; company?: string; audience?: string; date?: string; current?: string; status?: string; text?: string; ingredient?: string }

let writes = 0;
/** Grava a pasta no formato do extrator: um .md por bula e o indice.csv com BOM, uma linha ruim e tamanho sempre diferente. */
function write(rows: Row[]): void {
  const lines = rows.map((r, i) => {
    const file = `md/teste/${r.registration}-${writes}-${i}.md`;
    fs.mkdirSync(path.join(DIR, 'md', 'teste'), { recursive: true });
    fs.writeFileSync(path.join(DIR, file), `---\nfonte: "x"\n---\n\n> **Aviso:** Texto extraído automaticamente.\n\n${r.text ?? PROFESSIONAL}`);
    return [file, 'pdfs/x.pdf', 'abc', r.registration, r.name, r.ingredient ?? 'dorflex teste', r.company ?? 'LAB A', r.audience ?? 'profissional', '', r.date ?? '2026-11-25', r.current ?? '1', '100', r.status ?? 'ok', '2026-12-19T17:40:00', '0.1.10'].join(';');
  });
  fs.writeFileSync(path.join(DIR, 'indice.csv'), `\ufeff${[COLUMNS, ...lines].join('\n')}\nlinha;quebrada\n${'\n'.repeat(++writes)}`);
}
const run = async (args: Record<string, unknown>) => (await callTool('get_bula', { medication_name: 'Analgex', ...args }))!.content[0].text;

beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
beforeEach(() => fs.rmSync(path.join(DIR, 'indice.csv'), { force: true }));
afterAll(() => fs.rmSync(DIR, { recursive: true, force: true }));

describe('seções da bula', () => {
  it('separa as seções sem confundir citação, subtítulo e histórico com título', () => {
    const s = splitSections(PROFESSIONAL, 'profissional');
    expect(s.get('indicacao')!.texts[0]).toContain('siga a orientação do médico');
    expect(s.get('contraindicacoes')!.texts[0]).toContain('alergia');
    expect(s.get('interacoes')!.texts).toHaveLength(1);
    expect(s.get('interacoes')!.texts[0]).toContain('Não são conhecidas interações relevantes.');
    expect(s.get('interacoes')!.texts[0]).toContain('Subtítulo sem número');
    expect(s.get('reacoes_adversas')!.texts[0]).not.toContain('Registro e fabricante');
  });

  it('mantém as interações dentro de "O que devo saber antes" na bula do paciente', () => {
    const s = splitSections(PATIENT, 'paciente');
    expect(s.has('interacoes')).toBe(false);
    expect(s.get('advertencias')!.texts[0]).toContain('anticoagulantes');
    expect(s.get('armazenamento')!.texts[0]).toContain('umidade');
  });

  it('traz as versões diferentes de um arquivo com mais de uma bula', () => {
    const two = `${PROFESSIONAL}\nIDENTIFICAÇÃO DO MEDICAMENTO\n6. INTERAÇÕES MEDICAMENTOSAS\nNa forma injetável, não misture com soluções que contenham cálcio.\n7. CUIDADOS DE ARMAZENAMENTO\nGuarde em geladeira, entre 2 e 8 graus, até o momento do uso.`;
    expect(splitSections(two, 'profissional').get('interacoes')!.texts).toHaveLength(2);
  });
});

const SAFETY = 'não substituem a leitura da bula original nem a consulta com um médico';

describe('get_bula', () => {
  it('sem a pasta de textos, devolve o endereço oficial e avisa', async () => {
    const result = await callTool('get_bula', { medication_name: 'Analgex', section: 'interacoes' });
    expect(result!.isError).toBeUndefined();
    expect(result!.content[0].text).toContain('ainda não está disponível');
    expect(result!.content[0].text).toContain('nomeProduto=Analgex');
    expect(result!.content[0].text).toContain('não substitui a consulta com um médico');
  });

  it('traz a seção com a origem, o aviso, o original e a data da extração', async () => {
    write([{ registration: '123456789', name: 'ANALGEX' }]);
    const text = await run({ section: 'interacoes' });
    expect(text).toContain('Segundo extração em Markdown da bula do profissional de ANALGEX');
    expect(text).toContain('registro 123456789, publicada em 25/11/2026');
    expect(text).toContain('Consulte sempre o arquivo original da bula');
    expect(text).toContain('numeroRegistro=123456789');
    expect(text).toContain('texto extraído em 19/12/2026');
    expect(text).toContain('Não são conhecidas interações relevantes.');
    expect(text).not.toContain('pouco texto');
  });

  it('mantém o aviso em toda resposta que usa o texto, e reforça quando a extração falhou', async () => {
    write([{ registration: '123456789', name: 'ANALGEX', status: 'pouco texto (provavel PDF de imagem)' }]);
    for (const args of [{}, { section: 'superdose' }, { section: 'como_usar', offset: 12_000 }, { section: 'como_usar', offset: 9_999_999 }]) {
      const text = await run(args);
      expect(text).toContain('Consulte sempre o arquivo original da bula');
      expect(text).toContain('pode estar incompleto');
      // No começo e no fim, inclusive numa página do meio de uma seção longa
      expect(text.split(SAFETY)).toHaveLength(3);
      expect(text.indexOf(SAFETY)).toBeLessThan(600);
      expect(text.length - text.lastIndexOf(SAFETY)).toBeLessThan(400);
    }
    expect(await run({ section: 'superdose' })).toContain('não foi localizada');
  });

  it('percorre uma seção longa sem perder texto e avisa que está incompleta', async () => {
    write([{ registration: '123456789', name: 'ANALGEX' }]);
    let offset = 0;
    let count = 0;
    for (let i = 0; i < 10; i++) {
      const text = await run({ section: 'como_usar', offset });
      count += text.split('Este texto descreve').length - 1;
      const next = text.match(/com offset (\d+)\./);
      if (!next) break;
      expect(text).toContain('Seção incompleta nesta resposta');
      offset = Number(next[1]);
    }
    expect(count).toBe(400);
  });

  it('com vários produtos, conta e pergunta, sem mostrar texto; laboratório e registro resolvem', async () => {
    write([
      { registration: '111111111', name: 'ANALGEX', company: 'LAB ANTIGO', date: '2020-01-01' },
      { registration: '222222222', name: 'Analgex', company: 'LAB NOVO', date: '2026-10-01' },
      { registration: '333333333', name: 'ANALGEX', company: 'LAB FORA', date: '2026-12-01', current: '0' },
    ]);
    const text = await run({ section: 'interacoes' });
    expect(text).toContain('Há **2 produtos** com bula para esta busca: 0 do paciente e 2 do profissional de saúde');
    expect(text).toContain('pergunte à pessoa');
    expect(text).toContain('LAB ANTIGO, registro 111111111');
    expect(text).not.toMatch(/LAB FORA|Não são conhecidas interações/);
    expect(await run({ medication_name: '1.1111.1111.001-1', section: 'interacoes' })).toContain('LAB ANTIGO, registro 111111111');
    const lab = await run({ manufacturer: 'Novo', section: 'interacoes' });
    expect(lab).toContain('LAB NOVO, registro 222222222');
    expect(lab).toContain('Não são conhecidas interações');
    const missing = await run({ manufacturer: 'Neo Química' });
    expect(missing).toContain('Nenhum produto do laboratório "Neo Química"');
    expect(missing).toContain('LAB NOVO');
  });

  describe('por princípio ativo', () => {
    const oral = (text: string) => `APRESENTAÇÕES\nUSO ORAL\nUSO ADULTO\n${text}`;
    const injectable = `APRESENTAÇÕES\nVIA INTRAVENOSA\nUSO RESTRITO A HOSPITAIS\n${PROFESSIONAL}`;
    const ask = (args: Record<string, unknown> = {}) => run({ medication_name: 'paracetamol', section: 'interacoes', ...args });
    beforeEach(() => write([
      { registration: '111111111', name: 'PARACETAMOL', ingredient: 'PARACETAMOL', company: 'LAB CARTA', text: oral('Carta sem seções.') },
      { registration: '222222222', name: 'Febrex', ingredient: 'paracetamol', company: 'LAB MARCA', date: '2020-01-01', text: oral(PROFESSIONAL) },
      { registration: '222222222', name: 'Febrex', ingredient: 'paracetamol', company: 'LAB MARCA', date: '2020-01-01', audience: 'paciente', text: oral(PATIENT) },
      { registration: '333333333', name: 'paracetamol + cafeína', ingredient: 'paracetamol, cafeína', company: 'LAB DUPLO', date: '2026-12-01', text: oral(PROFESSIONAL) },
      { registration: '444444444', name: 'Infusamol', ingredient: 'paracetamol', company: 'LAB HOSPITALAR', date: '2026-12-10', text: injectable },
      { registration: '167250010', name: 'PRODUTO TESTE', ingredient: 'paracetamol', company: 'EMPRESA DE TESTE', date: '2026-12-01' },
    ]));

    it('separa por via, marca o que é de hospital e deixa associação e registro de teste de fora', async () => {
      const text = await ask();
      expect(text).toMatch(/- Oral [^\n]*: \*\*2\*\*\n/);
      expect(text).toContain('- Injetável: **1**, de uso restrito a hospitais');
      expect(text).toContain('Há também uma associação');
      expect(text).not.toMatch(/LAB DUPLO|EMPRESA DE TESTE|Não são conhecidas interações/);
      expect(await run({ medication_name: 'paracetamol + cafeína', section: 'interacoes' })).toContain('LAB DUPLO, registro 333333333');
      expect(await run({ medication_name: 'cafeina', section: 'interacoes' })).toContain('LAB DUPLO, registro 333333333');
    });

    it('só dá exemplo com a via informada, pula arquivo sem seções e nunca escolhe o de hospital sozinho', async () => {
      expect(await ask({ route: 'oral' })).toContain('é preciso escolher o produto');
      const example = await ask({ route: 'oral', example: true });
      expect(example).toContain('Esta bula é só um exemplo');
      expect(example).toContain('LAB MARCA, registro 222222222');
      expect(example).toContain('**Via de uso:** oral.');
      expect(await ask({ example: true })).not.toContain('LAB HOSPITALAR, registro 444444444, publicada');
      const injected = await ask({ route: 'injetavel' });
      expect(injected).toContain('LAB HOSPITALAR, registro 444444444, publicada');
      expect(injected).toContain('Confira com a pessoa se é este o produto');
      expect(injected).toContain('**Atenção:** este produto é de uso restrito a hospitais');
      expect(await run({ medication_name: 'febrex', section: 'interacoes' })).toContain('LAB MARCA, registro 222222222, publicada');
    });

    it('com preço na CMED, a restrição hospitalar vem de lá', async () => {
      const spy = vi.spyOn(priceStore, 'getByRegistration').mockImplementation(r => (r === '222222222' ? [{ hospitalOnly: true }] : r === '444444444' ? [{ hospitalOnly: false }] : []) as never);
      const text = await ask();
      expect(text).toContain('sendo 1 de uso restrito a hospitais');
      expect(text).toContain('- Injetável: **1**\n');
      spy.mockImplementation(() => [{ hospitalOnly: true }, { hospitalOnly: false }] as never);
      expect(await run({ medication_name: 'febrex', section: 'interacoes' })).toContain('Parte das apresentações deste produto é restrita a hospitais');
      spy.mockRestore();
    });
  });

  it('lê a via só onde a bula a declara', () => {
    const routes = (text: string) => leafletUse(text).routes.join('+');
    expect(routes('VIA DE ADMINISTRAÇÃO: INTRAVENOSA OU SUBCUTÂNEA')).toBe('injetavel');
    expect(routes('USO TÓPICO NASAL')).toBe('nariz');
    expect(routes('Cápsula com pó para inalação\nUSO ORAL')).toBe('inalatoria');
    expect(routes('USO ADULTO (RINITE COM PÓLIPO NASAL)\nUSO SUBCUTÂNEO')).toBe('injetavel');
    expect(routes('USO ORAL\nuso prévio de anticoagulantes injetáveis\nvia oral ou 40 mg de enoxaparina por via subcutânea.')).toBe('oral');
    expect(routes(`USO ORAL\n${LONG.repeat(80)}\nUSO INTRAVENOSO\n`)).toBe('oral+injetavel');
    expect(routes(`USO ORAL\n${LONG.repeat(80)}\nHistórico de alteração da bula\nUSO INTRAVENOSO\n`)).toBe('oral');
    expect(routes('Pomada dermatológica 5 mg/g')).toBe('pele');
    expect(routes('Texto que não diz nada.')).toBe('');
  });

  it('explica quando a bula é do paciente e quando o tipo pedido não existe', async () => {
    write([{ registration: '123456789', name: 'ANALGEX', audience: 'paciente', text: PATIENT }]);
    const text = await run({ section: 'interacoes' });
    expect(text).toContain('Não há texto da bula do profissional');
    expect(text).toContain('A bula do paciente não tem uma seção de interações medicamentosas');
    expect(text).toContain('anticoagulantes');
  });

  it('não lê arquivo fora da pasta e responde a nome sem bula', async () => {
    write([{ registration: '123456789', name: 'ANALGEX' }]);
    const index = path.join(DIR, 'indice.csv');
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(/md\/teste\/[^;]+/, '../../segredo.md'));
    expect(await run({ section: 'interacoes' })).toContain('não está disponível agora');
    expect(await run({ medication_name: 'remedio inexistente' })).toContain('Não há texto extraído');
  });
});
