/**
 * Baixa as bases vencidas para DATA_DIR e termina. No Docker roda em um
 * container separado, para o servidor público não precisar de internet.
 */
import { loadAllData } from './data/loader.js';

await loadAllData();
