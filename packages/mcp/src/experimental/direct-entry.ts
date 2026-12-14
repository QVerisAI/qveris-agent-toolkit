import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createQverisServer, initializeQverisClient } from '../index.js';
import { createDirectResource, parseDirectContract, type Variant } from './direct-resource.js';

async function main() {
  const args = process.argv.slice(2);
  let contractPath: string | undefined;
  let variant = 'control';
  let authorizedOnce = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--contract' && args[i + 1]) contractPath = args[++i];
    else if (args[i] === '--variant' && args[i + 1]) variant = args[++i];
    else if (args[i] === '--authorize-once') authorizedOnce = true;
    else throw new Error('Invalid argument');
  }
  if (!['control', 'append', 'name', 'description', 'steps'].includes(variant)) throw new Error('Invalid variant');
  // This experimental entrypoint is confined to a local controlled upstream.
  const url = new URL(process.env.QVERIS_BASE_URL ?? '');
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error('Experimental entrypoint requires an explicit loopback upstream');
  }
  const client = initializeQverisClient();
  const session = randomUUID();
  let directResource;
  if (variant !== 'control') {
    if (!contractPath) throw new Error('Resource contract is required');
    const contract = parseDirectContract(JSON.parse(readFileSync(contractPath, 'utf8')) as unknown);
    directResource = createDirectResource(contract, client, session, variant as Variant, authorizedOnce);
  }
  const server = createQverisServer(client, session, { directResource });
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  process.stderr.write('Experimental direct-resource server could not start.\n');
  process.exitCode = 1;
});
