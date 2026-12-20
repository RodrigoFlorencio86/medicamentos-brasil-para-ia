/**
 * Cartão que mostra um estudo dentro do chat (extensão MCP Apps). O HTML fica em
 * assets/estudo.html e recebe os dados do aplicativo, não da internet.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR } from '../config.js';

export const STUDY_CARD_URI = 'ui://saude-br/estudo.html';

const MIME_TYPE = 'text/html;profile=mcp-app';
const icon = `data:image/png;base64,${fs.readFileSync(path.join(ASSETS_DIR, 'icon-96.png')).toString('base64')}`;

export const studyCard = {
  resource: {
    uri: STUDY_CARD_URI,
    name: 'Cartão de estudo',
    description: 'Mostra um estudo sobre respostas de IA com os principais resultados e gráficos.',
    mimeType: MIME_TYPE,
  },
  contents: {
    uri: STUDY_CARD_URI,
    mimeType: MIME_TYPE,
    text: fs.readFileSync(path.join(ASSETS_DIR, 'estudo.html'), 'utf8').replace('{{ICON}}', icon),
    // O único endereço externo é o da fonte do próprio Claude.
    _meta: { ui: { prefersBorder: false, csp: { resourceDomains: ['https://assets.claude.ai'] } } },
  },
};
