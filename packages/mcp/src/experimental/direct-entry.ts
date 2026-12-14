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
  let unlimitedOnce = false;
  let approvedTestOrigin: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--contract' && args[i + 1]) contractPath = args[++i];
    else if (args[i] === '--variant' && args[i + 1]) variant = args[++i];
    else if (args[i] === '--authorize-once') authorizedOnce = true;
    else if (args[i] === '--authorize-unlimited-once') unlimitedOnce = true;
    else if (args[i] === '--approved-test-origin' && args[i + 1]) approvedTestOrigin = args[++i];
    else throw new Error('Invalid argument');
  }
  if (!['control', 'append', 'name', 'description', 'steps'].includes(variant)) throw new Error('Invalid variant');
  if (authorizedOnce && unlimitedOnce) throw new Error('Choose one authorization mode');
  const url = new URL(process.env.QVERIS_BASE_URL ?? '');
  const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname);
  const approvedTest =
    unlimitedOnce &&
    url.protocol === 'https:' &&
    approvedTestOrigin === url.origin &&
    /(^|[.-])(test|staging)([.-]|$)/i.test(url.hostname);
  if (!['http:', 'https:'].includes(url.protocol) || (!loopback && !approvedTest) || url.username || url.password)
    throw new Error('Experimental entrypoint requires loopback or an explicitly approved test origin');
  const client = initializeQverisClient();
  const session = randomUUID();
  let directResource;
  if (variant !== 'control') {
    if (!contractPath) throw new Error('Resource contract is required');
    const contract = parseDirectContract(JSON.parse(readFileSync(contractPath, 'utf8')) as unknown);
    directResource = createDirectResource(
      contract,
      client,
      session,
      variant as Variant,
      authorizedOnce || unlimitedOnce,
      unlimitedOnce ? 'approved-unlimited' : 'guarded-zero',
    );
  }
  const server = createQverisServer(client, session, { directResource, blockGenericCalls: unlimitedOnce });
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  process.stderr.write('Experimental direct-resource server could not start.\n');
  process.exitCode = 1;
});
