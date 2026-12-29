import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createReadOnlyPool } from '../services/rag/query.repository.ts';
import { readProfile } from './rag-admin-tools.service.ts';
import { createRagMcpServer } from './rag-tools.service.ts';

// Usage: node rag-mcp-stdio.js <connection-profile.json>. stdout carries the protocol only.
const profilePath = process.argv[2];
const pool = createReadOnlyPool(readProfile(profilePath));
serveStdio(() => createRagMcpServer(pool, profilePath));
