import { readFileSync } from 'node:fs';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { ConnectionProfile } from '../interfaces/rag/rag.interface.ts';
import { createReadOnlyPool } from '../services/rag/query.repository.ts';
import { createRagMcpServer } from './rag-tools.service.ts';

// Usage: node rag-mcp-stdio.js <connection-profile.json>. stdout carries the protocol only.
const profile = JSON.parse(readFileSync(process.argv[2], 'utf8')) as ConnectionProfile;
const pool = createReadOnlyPool(profile);
serveStdio(() => createRagMcpServer(pool));
