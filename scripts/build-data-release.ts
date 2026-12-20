/**
 * Baixa os arquivos oficiais da Anvisa, valida com os parsers do próprio
 * servidor e grava tudo compactado com um manifest.json.
 *
 *   npm run build-release     → release-output/ (usado pelo workflow semanal)
 *   npm run update-snapshot   → assets/ (cópia que vai dentro do pacote npm)
 *
 * Qualquer falha termina com código diferente de zero, para não publicar
 * arquivo incompleto.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { downloadOfficial, type DatasetSpec, type Manifest } from '../src/data/dataset.js';
import { supplementsSpec } from '../src/sources/anvisa-alimentos.js';
import { cannabisSpec } from '../src/sources/anvisa-cannabis.js';
import { medicationsSpec } from '../src/sources/anvisa-csv.js';
import { pricesSpec } from '../src/sources/cmed.js';

const outputDir = path.resolve(process.argv[2] ?? 'release-output');

async function build<T>(spec: DatasetSpec<T>) {
  const { data, meta, url } = await downloadOfficial(spec);
  const recordCount = spec.parse(data).length;
  if (recordCount < spec.minCount) throw new Error(`${spec.label}: ${recordCount} registros (mínimo ${spec.minCount})`);
  const gz = zlib.gzipSync(data, { level: 9 });
  console.log(`${spec.label}: ${recordCount} registros, ${(gz.length / 1e6).toFixed(1)} MB, dados de ${meta.dataDate}`);
  return { gz, entry: { file: `${spec.file}.gz`, dataDate: meta.dataDate, sourceUrl: url, recordCount } };
}

const built = await Promise.all([
  build(medicationsSpec),
  build(pricesSpec),
  build(cannabisSpec),
  build(supplementsSpec),
]);

fs.mkdirSync(outputDir, { recursive: true });
for (const { gz, entry } of built) fs.writeFileSync(path.join(outputDir, entry.file), gz);
const manifest: Manifest = { generatedAt: new Date().toISOString(), datasets: built.map(b => b.entry) };
fs.writeFileSync(path.join(outputDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Pronto em ${outputDir}`);
