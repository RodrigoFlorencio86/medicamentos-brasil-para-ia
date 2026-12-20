import AdmZip from 'adm-zip';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Medication, Supplement } from '../src/data/types.js';
import { normalize, parseActiveIngredients } from '../src/utils/text.js';

// Data da lista de preços que o teste controla, para o aviso de lista velha.
let pricesDate = new Date().toISOString();
vi.mock('../src/data/loader.js', () => ({
  waitForDataset: async () => 'ready',
  datasetStatus: (key: string) => (key === 'prices' ? { state: 'ready', meta: { origin: 'official', dataDate: pricesDate, fetchedAt: pricesDate } } : { state: 'ready' }),
}));
const { medicationStore } = await import('../src/data/store.js');
const { priceStore } = await import('../src/data/price-store.js');
const { supplementsStore } = await import('../src/data/supplements-store.js');
const { callTool } = await import('../src/tools.js');
const { findPmcFiles, parsePrices, prepareCmed } = await import('../src/sources/cmed.js');
const { crossTable, CrossError } = await import('../src/studies/table.js');

const run = async (name: string, args: unknown) => (await callTool(name, args))!.content[0].text;

const med = (name: string, holder: string, registrationNumber: string, active = true): Medication => ({
  name: normalize(name), nameRaw: name, manufacturer: normalize(holder), manufacturerRaw: holder, manufacturerCnpj: '',
  activeIngredients: parseActiveIngredients('diazepam'), activeIngredientsRaw: 'diazepam',
  category: 'NOVO', categoryRaw: 'Novo', registrationNumber, registrationStatus: active ? 'VALIDO' : 'VENCIDO',
  therapeuticClass: '', processNumber: '',
} as unknown as Medication);

const HEADER = 'SUBSTÂNCIA;LABORATÓRIO;REGISTRO;EAN 1;EAN 2;EAN 3;PRODUTO;APRESENTAÇÃO;TIPO DE PRODUTO (STATUS DO PRODUTO);PF 0%;PMC 0 %;RESTRIÇÃO HOSPITALAR;TARJA';
const PRICES = [
  HEADER,
  'DIAZEPAM;MOKSHA8;1642500140021;7898953165500;    -     ;    -     ;VALIUM;10 MG COM CT BL AL PLAS TRANS X 30;Novo;20,00;29,81;Não;Tarja Preta',
  'DIAZEPAM;MOKSHA8;1642500140013;7898953165494;7890000000017;;VALIUM;5 MG COM CT BL AL PLAS TRANS X 30;Novo;15,00;22,33;Não;Tarja Preta',
].join('\n');

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  medicationStore.load([
    med('VALIUM', 'MOKSHA8 BRASIL', '164250014'),
    med('VALIUM', 'BELFAR', '105710166', false),
    med('DIAZEPAM', 'LAB A', '111111111'),
    med('DIAZEPAM', 'LAB B', '122222222'),
  ]);
  priceStore.load(parsePrices(Buffer.from(PRICES, 'utf8')));
  const supp = (nameRaw: string, registrationNumber: string, brands: string[]): Supplement => ({
    registrationNumber, nameRaw, name: normalize(nameRaw), manufacturerRaw: 'EMPRESA X', manufacturer: 'empresa x', manufacturerCnpj: '',
    brands, brandsNormalized: brands.map(normalize), category: 'Suplementos alimentares', registrationStatus: 'VALIDO', registrationStatusRaw: 'Válido',
  } as unknown as Supplement);
  supplementsStore.load([supp('CREATINA MONOIDRATADA', '1', ['MARCA A']), supp('CREATINA EM PÓ', '2', ['MARCA B']), supp('ÔMEGA 3', '3', [])]);
});

describe('números de 13 dígitos e códigos de barras', () => {
  it('não confirma uma apresentação inventada: diz que só o registro do produto foi conferido', async () => {
    const text = await run('check_anvisa_registration', { registration_number: '1642500149999' });
    expect(text).toContain('## Registro do produto 164250014: Ativo');
    expect(text).toContain('**Conferido só o registro do produto**');
    expect(text).toContain('Os 4 últimos (9999)');
    expect(text).not.toContain('consta na lista');
  });

  it('confirma a apresentação que está na lista da CMED, com o mesmo resultado com ou sem pontos', async () => {
    for (const n of ['1642500140021', '1.6425.0014.002-1']) {
      const text = await run('check_anvisa_registration', { registration_number: n });
      expect(text).toContain('**Apresentação 1642500140021:** consta na lista de preços da CMED');
      expect(text).toContain('10 MG COM CT BL AL PLAS TRANS X 30');
      expect(text).toContain('não que ela esteja à venda');
    }
  });

  it('acha a apresentação pelo código de barras, também nas colunas EAN 2 e EAN 3', async () => {
    expect(await run('check_anvisa_registration', { registration_number: '7898953165500' })).toContain('é da apresentação 1642500140021');
    expect(await run('check_anvisa_registration', { registration_number: '7890000000017' })).toContain('é da apresentação 1642500140013');
    expect(await run('check_anvisa_registration', { registration_number: '7891111111111' })).toContain('O código de barras 7891111111111 não está na lista');
  });

  it('explica o formato quando o número não tem 9 nem 13 dígitos', async () => {
    expect(await run('check_anvisa_registration', { registration_number: '16425001400' })).toContain('tem 11 dígitos');
  });

  it('marca na conferência em lote o que foi e o que não foi confirmado', async () => {
    const text = await run('check_medication_list', { items: ['1642500140021', '1642500149999', '164250014', '7898953165500'] });
    expect(text).toContain('| 1642500140021 | apresentação, na CMED | 1 | 0 |');
    expect(text).toContain('| 1642500149999 | registro do produto; apresentação não confirmada | 1 | 0 |');
    expect(text).toContain('| 164250014 | registro do produto | 1 | 0 |');
    expect(text).toContain('| 7898953165500 | código de barras, na CMED | 1 | 0 |');
    expect(text).toContain('"Apresentação não confirmada"');
  });

  it('guarda os três códigos de barras e o número completo de cada linha da lista', () => {
    const [ten, five] = parsePrices(Buffer.from(PRICES, 'utf8'));
    expect(ten).toMatchObject({ registrationNumber: '164250014', presentationCode: '1642500140021', eans: ['7898953165500'] });
    expect(five.eans).toEqual(['7898953165494', '7890000000017']);
  });
});

describe('titular do registro e escolha do produto', () => {
  it('chama de titular quem a Anvisa informa e explica que quem fabrica pode ser outra empresa', async () => {
    const text = await run('get_medication_details', { registration_number: '164250014' });
    expect(text).toContain('- **Titular do registro:** MOKSHA8 BRASIL');
    expect(text).not.toContain('Fabricante');
    expect(text).toContain('Quem fabrica pode ser outra empresa');
  });

  it('com vários registros ativos para o nome, lista e pede para a pessoa escolher', async () => {
    const text = await run('get_medication_details', { name: 'diazepam' });
    expect(text).toContain('é preciso escolher o produto');
    expect(text).toContain('Há **2 registros**');
    expect(text).toContain('Não escolha por ela');
    expect(text).not.toContain('Titular do registro:');
  });

  it('com um só registro ativo para o nome exato, mostra a ficha e avisa dos inativos', async () => {
    const text = await run('get_medication_details', { name: 'Valium' });
    expect(text).toContain('MOKSHA8 BRASIL');
    expect(text).toContain('Há também 1 registro(s) inativo(s) com o mesmo nome');
    expect(text).toContain('Número da apresentação: 1642500140021');
  });

  it('não diz que o produto saiu do mercado quando não há preço', async () => {
    expect(await run('get_medication_details', { registration_number: '111111111' })).toContain('não quer dizer que o produto saiu do mercado');
  });

  it('suplemento com vários cadastros para o nome: lista e pede para escolher', async () => {
    const text = await run('get_supplement_details', { name: 'creatina' });
    expect(text).toContain('Há **2 cadastros**');
    expect(await run('get_supplement_details', { name: 'ômega 3' })).toContain('- **Empresa:** EMPRESA X');
    expect(await run('get_supplement_details', { name: 'marca b' })).toContain('CREATINA EM PÓ');
  });
});

describe('lista de preços da CMED', () => {
  it('avisa quando a lista usada tem mais de 40 dias', async () => {
    pricesDate = new Date().toISOString();
    expect(await run('check_price', { medication_name: 'valium' })).not.toContain('**Atenção:**');
    pricesDate = new Date(Date.now() - 72 * 86_400_000).toISOString();
    const text = await run('check_price', { medication_name: 'valium' });
    expect(text).toContain('**Atenção:** a lista de preços da CMED usada aqui é de');
    expect(text).toContain('de 72 dias atrás');
    expect(await run('search_medications', { query: 'valium' })).not.toContain('**Atenção:**');
    pricesDate = new Date().toISOString();
  });

  it('acha na página da CMED a planilha mais nova, nos dois jeitos de escrever o endereço', () => {
    const html = [
      '<a href="/anvisa/pt-br/assuntos/medicamentos/cmed/precos/arquivos/lista_pmc_20261109_120000000.xlsx/@@download/file">PMC</a>',
      '"url":"https:\\u002F\\u002Fwww.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos/arquivos/lista_pmc_20261209_150724390.xlsx\\u002F@@download\\u002Ffile"',
      '<a href="/anvisa/pt-br/assuntos/medicamentos/cmed/precos/arquivos/lista_pmvg_20261209_150724390.xlsx/@@download/file">PMVG</a>',
    ].join('\n');
    const files = findPmcFiles(html);
    expect(files.map(f => f.dataDate?.slice(0, 10))).toEqual(['2026-12-09', '2026-11-09']);
    expect(files[0].url).toBe('https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos/arquivos/lista_pmc_20261209_150724390.xlsx/@@download/file');
  });

  it('lê a planilha .xlsx como o arquivo em texto: textos compartilhados, texto na célula e números', () => {
    const header = ['SUBSTÂNCIA', 'LABORATÓRIO', 'REGISTRO', 'EAN 1', 'PRODUTO', 'APRESENTAÇÃO', 'TIPO DE PRODUTO (STATUS DO PRODUTO)', 'PMC 0 %'];
    const strings = [...header, 'DIAZEPAM', 'MOKSHA8 &amp; CIA', '1642500140021', '7898953165500', 'VALIUM', '10 MG; CX', 'Novo'];
    const cell = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
    const cols = 'ABCDEFGH';
    const sheet = '<worksheet><sheetData>'
      + `<row r="1">${header.map((_, i) => cell(`${cols[i]}1`, i)).join('')}</row>`
      + `<row r="2">${[8, 9, 10, 11, 12, 13, 14].map((s, i) => cell(`${cols[i]}2`, s)).join('')}<c r="H2"><v>29.81</v></c></row>`
      + `<row r="3"><c r="A3" t="inlineStr"><is><t>OUTRA</t></is></c><c r="C3" t="s"><v>10</v></c><c r="E3" t="inlineStr"><is><r><t>MAR</t></r><r><t>CA</t></r></is></c><c r="H3"><v>5</v></c></row>`
      + '</sheetData></worksheet>';
    const zip = new AdmZip();
    zip.addFile('xl/worksheets/sheet1.xml', Buffer.from('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Cabeçalho</t></is></c></row></sheetData></worksheet>'));
    zip.addFile('xl/worksheets/sheet2.xml', Buffer.from(sheet));
    zip.addFile('xl/sharedStrings.xml', Buffer.from(`<sst>${strings.map(s => `<si><t>${s}</t></si>`).join('')}</sst>`));
    const prices = parsePrices(prepareCmed(zip.toBuffer()));
    expect(prices).toHaveLength(2);
    expect(prices[0]).toMatchObject({ laboratory: 'MOKSHA8 & CIA', presentation: '10 MG; CX', presentationCode: '1642500140021', eans: ['7898953165500'] });
    expect(prices[0].pmc).toEqual({ '0': 29.81 });
    expect(prices[1]).toMatchObject({ productRaw: 'MARCA', pmc: { '0': 5 } });
  });

  it('o arquivo em texto continua passando pelo mesmo caminho, sem linhas repetidas', () => {
    const text = prepareCmed(Buffer.from(`${PRICES}\n${PRICES.split('\n')[1]}`, 'utf8')).toString('utf8');
    expect(text.split('\n')).toHaveLength(3);
  });
});

describe('filtros dos estudos', () => {
  const table = {
    id: 't',
    questions: [{ code: 'T1_Q1', text: 'Pergunta' }],
    models: [
      { name: 'GPT-4.1', provider: 'OpenAI', webSearch: false },
      { name: 'GPT-5 Mini', provider: 'OpenAI', webSearch: false },
      { name: 'Claude Haiku', provider: 'Anthropic', webSearch: false },
    ],
    names: [{ label: 'Marca', entity: 'marca' }],
    rows: [[0, 0, 1, [0], 0, 0], [0, 1, 1, [], 0, 0], [0, 2, 1, [0], 0, 0]] as Array<[number, number, number, number[], 0 | 1, 0 | 1]>,
  };

  it('pede para escolher quando o nome do modelo casa com mais de um', () => {
    expect(() => crossTable(table, { groupBy: 'model', webSearch: false, model: 'GPT' })).toThrow(CrossError);
    expect(() => crossTable(table, { groupBy: 'model', webSearch: false, model: 'GPT' })).toThrow('corresponde a 2 opções');
  });

  it('aceita o nome exato, o pedaço que casa com um só e o provedor com vários modelos', () => {
    expect(crossTable(table, { groupBy: 'model', webSearch: false, model: 'gpt-4.1' }).total.total).toBe(1);
    expect(crossTable(table, { groupBy: 'model', webSearch: false, model: 'haiku' }).total.total).toBe(1);
    expect(crossTable(table, { groupBy: 'model', webSearch: false, provider: 'openai' }).total.total).toBe(2);
  });
});
