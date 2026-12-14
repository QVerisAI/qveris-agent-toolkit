/** Explicit stdio experiment; normal entrypoint and default behavior are unchanged. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { v4 as uuidv4 } from 'uuid';
import { createQverisServer, initializeQverisClient } from '../index.js';
import { compactDiscover } from './compact-discover.js';

const budget = Number(process.argv[2]);
if (!Number.isSafeInteger(budget) || budget < 1) throw new Error('Provide a positive UTF-8 byte budget');
const server = createQverisServer(initializeQverisClient(), uuidv4(), {
  discoverProjection: (result) => compactDiscover(result, budget),
});
await server.connect(new StdioServerTransport());
