#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadAllData, scheduleRefreshes } from './data/loader.js';
import { createServer } from './server.js';

// Conecta antes de carregar: o cliente espera o initialize em poucos segundos.
await createServer().connect(new StdioServerTransport());
void loadAllData();
scheduleRefreshes();
