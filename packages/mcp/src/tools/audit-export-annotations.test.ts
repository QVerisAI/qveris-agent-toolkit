import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { QverisClient } from '../api/client.js';
import { executeCreditsLedger } from './credits-ledger.js';
import { executeUsageHistory } from './usage-history.js';

describe('audit file export side effects', () => {
  it.each([
    ['usage_history', 'getUsageHistory', executeUsageHistory],
    ['credits_ledger', 'getCreditsLedger', executeCreditsLedger],
  ] as const)('%s can overwrite a prior same-second export', async (_name, method, execute) => {
    const dir = mkdtempSync(join(tmpdir(), 'qveris-audit-annotation-'));
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
    try {
      const getRows = vi
        .fn()
        .mockResolvedValueOnce({ items: [{ id: 'first' }], total: 1 })
        .mockResolvedValueOnce({ items: [{ id: 'second' }], total: 1 });
      const client = { [method]: getRows } as unknown as QverisClient;
      const first = await execute(client, { mode: 'export_file' });
      const path = first.file_path as string;
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ id: 'first' });
      const second = await execute(client, { mode: 'export_file' });
      expect(second.file_path).toBe(path);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ id: 'second' });
    } finally {
      vi.useRealTimers();
      cwd.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
