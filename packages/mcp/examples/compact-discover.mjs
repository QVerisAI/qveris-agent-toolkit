// Offline experiment: pass a complete Discover structured result on stdin.
// This does not connect to a service, register a tool or authorize execution.
import { compactDiscover } from '../dist/experimental/compact-discover.js';

const maxBytes = Number(process.argv[2]);
let input = '';
for await (const chunk of process.stdin) input += chunk;
try {
  process.stdout.write(`${JSON.stringify(compactDiscover(JSON.parse(input), maxBytes))}\n`);
} catch (error) {
  process.stderr.write(`Projection blocked: ${error.message}\n`);
  process.exitCode = 1;
}
