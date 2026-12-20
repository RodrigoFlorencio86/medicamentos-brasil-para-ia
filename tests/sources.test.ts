import { describe, expect, it } from 'vitest';
import { PriceStore } from '../src/data/price-store.js';
import { MedicationStore } from '../src/data/store.js';
import { parseSupplements } from '../src/sources/anvisa-alimentos.js';
import { parseCannabis } from '../src/sources/anvisa-cannabis.js';
import { parseMedications } from '../src/sources/anvisa-csv.js';
import { loadCid10 } from '../src/sources/cid10.js';
import { parsePrice, parsePrices } from '../src/sources/cmed.js';

const latin1 = (...lines: string[]) => Buffer.from(lines.join('\r\n'), 'latin1');

const MED_HEADER =
  'TIPO_PRODUTO;NOME_PRODUTO;DATA_FINALIZACAO_PROCESSO;CATEGORIA_REGULATORIA;NUMERO_REGISTRO_PRODUTO;DATA_VENCIMENTO_REGISTRO;NUMERO_PROCESSO;CLASSE_TERAPEUTICA;EMPRESA_DETENTORA_REGISTRO;SITUACAO_REGISTRO;PRINCIPIO_ATIVO';
const med = (name: string, reg: string, status: string, category = 'Similar') =>
  `"MEDICAMENTO";"${name}";"01/01/2020";"${category}";${reg};"082036";"2535";"CLASSE";"123 - LABORATÓRIO X S/A";"${status}";"orlistate"`;

describe('medicamentos', () => {
  it('considera ativo o registro que aparece como ativo e inativo, em qualquer ordem', () => {
    const meds = parseMedications(latin1(
      MED_HEADER,
      med('ORLISTATE', '102351042', 'Inativo'), med('ORLISTATE', '102351042', 'Ativo'), med('ORLISTATE', '102351042', 'Ativo'),
      med('NAC', '135690281', 'Ativo'), med('NAC', '135690281', 'Inativo'),
      med('MEFOXIN', '100290020', 'Inativo'),
    ));
    expect(meds.map(m => [m.nameRaw, m.registrationStatus])).toEqual([
      ['ORLISTATE', 'VALIDO'], ['NAC', 'VALIDO'], ['MEFOXIN', 'VENCIDO'],
    ]);
    expect(meds[0].manufacturerRaw).toBe('LABORATÓRIO X S/A');
  });

  it('não chama de referência um medicamento novo e conserta a categoria com acento perdido', () => {
    const [novo, fito] = parseMedications(latin1(MED_HEADER, med('A1', '111111111', 'Ativo', 'Novo'), med('B1', '222222222', 'Ativo', 'FITOTER?PICO')));
    expect(novo.category).toBe('NOVO');
    expect([fito.category, fito.categoryRaw]).toEqual(['FITOTERAPICO', 'Fitoterápico']);
  });

  it('acha o registro pelo número completo da embalagem', () => {
    const store = new MedicationStore();
    store.load(parseMedications(latin1(MED_HEADER, med('ORLISTATE', '102351042', 'Ativo'), med('SEM NUMERO', '', 'Ativo'))));
    expect(store.getByRegistration('1.0235.1042.003-5')?.nameRaw).toBe('ORLISTATE');
    expect(store.getByRegistration('102351042')?.nameRaw).toBe('ORLISTATE');
    expect(store.getByRegistration('---')).toBeUndefined();
  });
});

describe('preços', () => {
  const prices = parsePrices(Buffer.from([
    '\uFEFFSUBSTÂNCIA;LABORATÓRIO;REGISTRO;EAN 1;PRODUTO;APRESENTAÇÃO;TIPO DE PRODUTO (STATUS DO PRODUTO);PF Sem Impostos;PF 0%;PF 17,5 %;PF 17,5 %  ALC;PF 18 %;PMC 18 %;RESTRIÇÃO HOSPITALAR;TARJA',
    'CLORIDRATO DE METFORMINA;LAB A;1023510420035;789;CLORIDRATO DE METFORMINA;500 MG COM CT BL X 30;Genérico;10,00;11,00;12,50;99,99;1.234,56*;17,10;Não;Tarja Vermelha',
    'CLORIDRATO DE METFORMINA;LAB A;1023510420043;790;CLORIDRATO DE METFORMINA;850 MG COM CT BL X 30;Genérico;10,00;11,00;12,50;99,99;13,00;;Sim;- (*)',
    'ÁLCOOL "70;LAB B;1999999990011;;ASPA SOLTA;1 L;Específico;1,00;1,00;1,00;1,00;1,00;2,00;Não;',
    'OUTRA;LAB C;1888888880011;;DEPOIS DA ASPA;1 L;Específico;1,00;1,00;1,00;1,00;1,00;2,00;Não;',
  ].join('\n'), 'utf8'));

  it('separa a alíquota comum da de Área de Livre Comércio e ignora o asterisco', () => {
    expect(prices[0].pf).toEqual({ '0': 11, '17,5': 12.5, '18': 1234.56 });
    expect(prices[0].pmc).toEqual({ '18': 17.1 });
    expect(prices[1]).toMatchObject({ hospitalOnly: true, tarja: undefined, pmc: {} });
  });

  it('continua lendo depois de uma aspa solta', () => {
    expect(prices.at(-1)?.productRaw).toBe('DEPOIS DA ASPA');
  });

  it('trata preço vazio como ausente', () => {
    expect([parsePrice(''), parsePrice('    -     '), parsePrice(undefined)]).toEqual([undefined, undefined, undefined]);
  });

  it('filtra pela apresentação sem depender de espaço ou maiúscula', () => {
    const store = new PriceStore();
    store.load(prices);
    const [group] = store.search('metformina', '500mg');
    expect(group.presentations.map(p => p.presentation)).toEqual(['500 MG COM CT BL X 30']);
    expect(store.search('metformina inexistente')).toEqual([]);
  });
});

describe('suplementos, cannabis e CID-10', () => {
  it('deixa fora da base o que não é suplemento', () => {
    const header = 'NO_PRODUTO;NU_REGISTRO_NOTIFICACAO_PRODUTO;NO_RAZAO_SOCIAL_EMPRESA;MARCAS;SITUACAO_REGISTRO;DS_CATEGORIA_PRODUTO;DS_ALEGACAO_FUNCIONAL;DT_CARGA_ETL';
    const items = parseSupplements(latin1(
      header,
      '"CREATINA";"253";"EMPRESA";"M1 ; M2";"Ativo";"Suplementos alimentares";"a ; b";"18/12/2026"',
      '"PALMITO";"254";"EMPRESA";"";"Inativo";"VEGETAIS EM CONSERVA (PALMITO)";;"18/12/2026"',
    ));
    expect(items.map(s => [s.nameRaw, s.brands, s.functionalClaims])).toEqual([['CREATINA', ['M1', 'M2'], 'a ; b']]);
  });

  it('mostra uma vez só o suplemento repetido, com o vencimento mais distante', () => {
    const header = 'NO_PRODUTO;NU_REGISTRO_NOTIFICACAO_PRODUTO;DT_VENCIMENTO_REGISTRO;DS_CATEGORIA_PRODUTO;OUTRO_CAMPO';
    const row = (expiry: string, other: string) => `"CREATINA";"253";"${expiry}";"Suplementos alimentares";"${other}"`;
    const items = parseSupplements(latin1(header, row('01/12/2029', 'a'), row('01/12/2030', 'b'), row('01/12/2029', 'c')));
    expect(items.map(s => s.registrationExpiry?.getFullYear())).toEqual([2030]);
  });

  it('lê o arquivo de cannabis com e sem cabeçalho', () => {
    const row = '"2535";1;"EMPRESA";"29/04/2029 00:00:00";"042029";"60659";"CANABIDIOL X";"042029";"105730074";1;;29;;1;;9;;"1";;"canabidiol";"Válido";"x";"y"';
    const header = 'NU_PROCESSO;CO_TIPO_PRODUTO;NO_RAZAO_SOCIAL_EMPRESA';
    expect(parseCannabis(latin1(row))).toEqual(parseCannabis(latin1(header, row)));
    expect(parseCannabis(latin1(row))[0]).toMatchObject({ nameRaw: 'CANABIDIOL X', registrationStatus: 'VALIDO' });
  });

  it('carrega a CID-10 do pacote', () => {
    const entries = loadCid10();
    expect(entries.length).toBeGreaterThan(10_000);
    expect(entries.find(e => e.code === 'E11')?.description).toMatch(/diabetes/i);
  });
});
