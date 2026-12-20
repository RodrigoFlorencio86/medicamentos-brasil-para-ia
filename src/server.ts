import fs from 'fs';
import path from 'path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema, ErrorCode, ListResourcesRequestSchema, ListToolsRequestSchema, McpError, ReadResourceRequestSchema, type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ASSETS_DIR, SERVER } from './config.js';
import { studyCard } from './studies/card.js';
import { callTool, TOOLS } from './tools.js';

const INSTRUCTIONS =
  'Dados públicos brasileiros de saúde (Anvisa, CMED e DATASUS), organizados pela GenSearch Me, sem vínculo com esses órgãos, '
  + 'e estudos da GenSearch Me sobre o que modelos de IA respondem. '
  + 'Cite a fonte e a data que vêm em cada resposta. As bases não informam indicação, dose nem interação. '
  + 'Para isso, get_bula traz o texto extraído da bula: diga que é uma extração em Markdown, de qual bula e de que data, '
  + 'e, quando houver vários produtos com o mesmo nome ou princípio ativo, pergunte à pessoa qual é o dela antes de escolher. '
  + 'Repita sempre o aviso de segurança: os trechos não substituem a leitura da bula original nem a consulta com um médico. Não recomende tratamento nem dose.';

const ICON = {
  src: `data:image/png;base64,${fs.readFileSync(path.join(ASSETS_DIR, 'icon-96.png')).toString('base64')}`,
  mimeType: 'image/png',
  sizes: ['96x96'],
};

const toolList: Tool[] = TOOLS.map(t => ({
  name: t.name,
  title: t.title,
  description: t.description,
  inputSchema: z.toJSONSchema(t.input, { io: 'input' }) as Tool['inputSchema'],
  annotations: {
    title: t.title,
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  // A chave com barra é a forma antiga, que alguns aplicativos ainda leem.
  ...(t.ui ? { _meta: { ui: { resourceUri: t.ui }, 'ui/resourceUri': t.ui } } : {}),
}));

export function createServer(): Server {
  const server = new Server(
    {
      name: SERVER.NAME,
      title: SERVER.TITLE,
      version: SERVER.VERSION,
      description: SERVER.DESCRIPTION,
      websiteUrl: SERVER.WEBSITE,
      icons: [ICON],
    },
    { capabilities: { tools: {}, resources: {} }, instructions: INSTRUCTIONS },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolList }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const result = await callTool(params.name, params.arguments);
    if (!result) throw new McpError(ErrorCode.InvalidParams, `Ferramenta desconhecida: ${params.name}`);
    return result;
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [studyCard.resource] }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    if (params.uri !== studyCard.resource.uri) throw new McpError(ErrorCode.InvalidParams, `Recurso desconhecido: ${params.uri}`);
    return { contents: [studyCard.contents] };
  });
  return server;
}
