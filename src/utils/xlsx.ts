import AdmZip from 'adm-zip';

/**
 * Leitor mínimo de planilha .xlsx, só o que a lista de preços da CMED usa:
 * textos compartilhados, textos na célula e números. Sem fórmulas nem datas.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(xml: string): string {
  return xml.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[code] ?? all;
  });
}

/** Junta os pedaços de texto de um <si> ou <is>, inclusive os com formatação (<r><t>). */
const joinText = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => decode(m[1])).join('');

function sharedStrings(zip: AdmZip): string[] {
  const xml = zip.getEntry('xl/sharedStrings.xml')?.getData().toString('utf8') ?? '';
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => joinText(m[1] ?? ''));
}

/** "A" = 0, "Z" = 25, "AA" = 26 */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}

/** Número como texto brasileiro, como a CMED escreve nos arquivos em texto: 7.9 vira "7,9". */
function numberText(v: string): string {
  if (!/^-?\d+(\.\d+)?(E[+-]?\d+)?$/i.test(v)) return v;
  const n = Number(v);
  return Number.isInteger(n) ? n.toFixed(0) : String(n).replace('.', ',');
}

function rows(xml: string, strings: string[]): string[][] {
  const out: string[][] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const body = c[2] ?? '';
      const col = columnIndex(/\br="([A-Z]+)\d*"/.exec(attrs)?.[1] ?? String.fromCharCode(65 + cells.length));
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's') value = strings[Number(v)] ?? '';
      else if (type === 'inlineStr') value = joinText(body);
      else if (v !== undefined) value = type === 'str' || type === 'b' || type === 'e' ? decode(v) : numberText(v);
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    out.push(cells);
  }
  return out;
}

/** As linhas da primeira aba cujo cabeçalho tem todas as colunas pedidas. */
export function readXlsxTable(data: Buffer, required: string[]): string[][] {
  const zip = new AdmZip(data);
  const strings = sharedStrings(zip);
  const sheets = zip.getEntries()
    .filter(e => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.entryName))
    .sort((a, b) => Number(/\d+/.exec(a.entryName.slice(14))?.[0]) - Number(/\d+/.exec(b.entryName.slice(14))?.[0]));
  for (const sheet of sheets) {
    const xml = sheet.getData().toString('utf8');
    const firstRow = /<row\b[^>]*>[\s\S]*?<\/row>/.exec(xml)?.[0] ?? '';
    const header = rows(firstRow, strings)[0]?.map(h => h.trim()) ?? [];
    if (required.every(r => header.includes(r))) return rows(xml, strings);
  }
  throw new Error(`nenhuma aba da planilha tem as colunas ${required.join(', ')}`);
}

const csvField = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** A tabela em texto separado por ponto e vírgula, como os arquivos de dados abertos da Anvisa. */
export function xlsxToCsv(data: Buffer, required: string[]): Buffer {
  const table = readXlsxTable(data, required);
  return Buffer.from(table.filter(r => r.some(c => c !== '')).map(r => r.map(csvField).join(';')).join('\n'), 'utf8');
}

/** Planilhas .xlsx são arquivos zip: começam com "PK". */
export const isZip = (data: Buffer) => data.length > 4 && data[0] === 0x50 && data[1] === 0x4b;
