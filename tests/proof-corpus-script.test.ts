import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const script = resolve('scripts/regenerate-proof-corpus.mjs');

it('stops with the proof number when an affected version is ambiguous', () => {
  const source = JSON.stringify({
    rules: [
      { id: 'R', version: 1 },
      { id: 'R', version: 2 },
    ],
    skipped: [
      { ruleId: 'R', version: 1, reason: 'INHIBITED' },
      { ruleId: 'R', version: 2, reason: 'INHIBITED' },
    ],
    exceptions: [{ kind: 'inhibit', affected: [{ ruleId: 'R' }] }],
  });
  let error: Error & { stderr?: Buffer };
  try {
    execFileSync(process.execPath, [script, '--stdin'], { input: `${source}\n` });
    throw new Error('the corpus script accepted an ambiguous version');
  } catch (caught) {
    error = caught as Error & { stderr?: Buffer };
  }
  expect(String(error.stderr ?? error.message)).toContain('proof 1');
});

it('qualifies selected references on items from their applied version', () => {
  const source = JSON.stringify({
    rules: [{ id: 'R', version: 2 }],
    applied: [{ ruleId: 'R', version: 2, output: 'value', subject: '/e/@1' }],
    items: [{ output: 'value', subject: '/e/@1', selected: { ruleId: 'R' } }],
  });
  const output = execFileSync(process.execPath, [script, '--stdin'], {
    input: `${source}\n`,
    encoding: 'utf8',
  });
  const proof = JSON.parse(output) as { items: [{ selected: { version: number } }] };
  expect(proof.items[0].selected.version).toBe(2);
});
