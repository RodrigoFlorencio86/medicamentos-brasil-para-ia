import { normalize } from '../utils/text.js';

/** Vias de uso, na ordem em que aparecem para a pessoa. */
const ROUTE_DEFS = [
  { key: 'oral', label: 'Oral (comprimido, cápsula, gotas, xarope, pó)', words: /\b(oral|sublingual)\b/ },
  { key: 'injetavel', label: 'Injetável', words: /\b(intra-?(venos|muscul|articul|dermic|tec|vitre|cavern|osse|lesion|arteri|sinovi|perit|pleur|ocular|burs|vascul)|endovenos|subcutane|injet|infus|(epi|peri)dural|raqui|infiltra)/ },
  { key: 'pele', label: 'Na pele, no couro cabeludo ou nas unhas (creme, pomada, gel, loção, adesivo)', words: /\b(topic|dermatologic|cutane|transdermic|capilar|percutane|ungueal|extern)/ },
  { key: 'olhos', label: 'Nos olhos (colírio, pomada oftálmica)', words: /\b(oftalmic|ocular)/ },
  { key: 'ouvido', label: 'No ouvido', words: /\b(otologic|auricular)/ },
  { key: 'nariz', label: 'No nariz', words: /\b(intra-?)?nasal\b/ },
  { key: 'inalatoria', label: 'Inalação (bombinha, pó, nebulização)', words: /\b(inala|nebuliza)/ },
  { key: 'boca', label: 'Na boca ou na garganta (pastilha, spray, enxaguante)', words: /\b(bucal|orofaring|bucofaring|gengival|odontologic)/ },
  { key: 'vaginal', label: 'Vaginal ou intrauterina', words: /\b(vaginal|intravaginal|intra-?uterin|ginecologic)/ },
  { key: 'retal', label: 'Retal', words: /\b(ano)?rr?etal\b/ },
] as const;

export type Route = (typeof ROUTE_DEFS)[number]['key'];
export const ROUTES = ROUTE_DEFS.map(r => r.key) as [Route, ...Route[]];
export const routeLabel = (route: Route) => ROUTE_DEFS.find(r => r.key === route)!.label;

/** "USO TÓPICO NASAL" é no nariz, e "INALATÓRIO POR VIA ORAL" é inalação: a via mais específica vale. */
function routesIn(text: string): Route[] {
  const t = normalize(text).replace(/\([^)]*\)/g, ' ');
  const found = ROUTE_DEFS.filter(r => r.words.test(t)).map(r => r.key);
  const local = found.some(r => !['oral', 'injetavel', 'pele'].includes(r));
  return found.filter(r => !(local && r === 'pele') && !(found.includes('inalatoria') && r === 'oral'));
}

/** Onde fica a identificação: nome, apresentações, via e composição */
const HEAD = 4_000;
/** "USO ORAL", "VIA DE ADMINISTRAÇÃO: INTRAVENOSA", "Uso subcutâneo" no começo da linha */
const ROUTE_LINE = /^[\s#*|•_-]*(?:PARA\s+)?(?:USO|VIAS?(?:[ \t]+DE[ \t]+\S+)?|ADMINISTRAÇÃO)\b.{0,100}$/gim;
/** Depois do começo, só uma linha própria em maiúsculas: é a segunda bula do mesmo arquivo, e não uma frase. */
const ROUTE_CAPS = /^[\s#*|•_-]*(?:USO|VIAS?(?:[ \t]+DE[ \t]+[A-ZÀ-Ý]+)?)[: \t]+[A-ZÀ-Ý][A-ZÀ-Ý \t,/():.-]{3,80}$/gm;
/** A tabela de alterações, no fim, cita apresentações de outras bulas. */
const HISTORY = /^[\s#*|_-]*(?:anexo b\b|hist[óo]rico d[eao]s? altera)/im;
/** Em minúsculas, a via precisa vir logo depois: "uso prévio de anticoagulantes injetáveis" é frase, e não a via da bula. */
const ROUTE_NEXT = new RegExp(`^[^a-z]*(?:para )?(?:uso|vias?(?: de \\S+)?|administracao)[:\\s]+(?:(?:por|pela|somente|exclusivamente|adulto|pediatrico|e|via)\\s+)*(?:${ROUTE_DEFS.map(r => r.words.source).join('|')})`);
const declares = (line: string) => line === line.toUpperCase() || (line.length <= 60 && !/\d/.test(line) && ROUTE_NEXT.test(normalize(line)));
const FORMS: [RegExp, Route][] = [
  [/\b(comprimidos?|capsulas?|drageas?|xarope|(solucao|suspensao) oral|gotas|granulado)\b/, 'oral'],
  [/\b(injetave(l|is)|para infusao|frascos?-ampolas?)\b/, 'injetavel'],
  [/\b(creme|pomada|gel|locao|shampoo|xampu|esmalte)\b/, 'pele'],
];

export interface LeafletUse {
  /** Vazio quando o texto não diz */
  routes: Route[];
  /** A bula diz que o uso é restrito a hospitais ou serviços de saúde */
  hospital: boolean;
}

/** Via de uso e restrição hospitalar, pelo que a própria bula declara. */
export function leafletUse(markdown: string): LeafletUse {
  const history = markdown.slice(HEAD).search(HISTORY);
  const body = history < 0 ? markdown : markdown.slice(0, HEAD + history);
  const head = body.slice(0, HEAD);
  const lines = [...head.matchAll(ROUTE_LINE), ...body.matchAll(ROUTE_CAPS)].map(m => m[0]).filter(declares);
  let routes = new Set(lines.flatMap(routesIn));
  // Cápsula ou solução para inalar às vezes vem como "uso oral".
  if (!routes.has('injetavel') && !routes.has('nariz') && /\b(para|de) inalacao\b|\binalante\b|\bpara nebulizacao\b/.test(normalize(head.slice(0, 1_500)))) routes = new Set(['inalatoria']);
  if (routes.size === 0) {
    const text = normalize(head.slice(0, 3_000));
    routes = new Set(FORMS.filter(([form]) => form.test(text)).map(([, route]) => route));
  }
  return {
    routes: ROUTES.filter(r => routes.has(r)),
    hospital: /\buso\s+(restrito|exclusivo|exclusivamente|somente|apenas)\s+(a|em|para|de)\s+(uso\s+)?(hospita|ambientes?\s+hospita|estabelecimentos?\s+de\s+saude)|\buso\s+(exclusivo\s+|exclusivamente\s+)?hospitalar\b/.test(normalize(body)),
  };
}
