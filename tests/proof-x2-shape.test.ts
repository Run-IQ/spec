import { describe, expect, it } from 'vitest';
import { validateProof } from '../src/index.js';
import { entryWith, proofWith } from './proof-cases.js';

const first = (value: unknown): string | undefined => validateProof(value).errors[0];

describe('spec X2 reference versions', () => {
  it.each([
    ['selected', entryWith('outputs', 3, { selected: { ruleId: 'vat:R2' } })],
    ['affected', entryWith('exceptions', 0, { affected: [{ ruleId: 'r2' }] })],
  ])('%s requires version', (_name, proof) => {
    expect(first(proof)).toMatch(/version is required$/);
  });

  it.each([0, -1, 1.5, '1'])('refuses selected version %j', (version) => {
    const proof = entryWith('outputs', 3, { selected: { ruleId: 'vat:R2', version } });
    expect(first(proof)).toBe('outputs[3].selected.version must be a positive integer');
  });

  it.each([0, -1, 1.5, '1'])('refuses affected version %j', (version) => {
    const proof = entryWith('exceptions', 0, { affected: [{ ruleId: 'r2', version }] });
    expect(first(proof)).toBe('exceptions[0].affected[0].version must be a positive integer');
  });

  it('refuses unknown members beside a selected version', () => {
    const proof = entryWith('outputs', 3, {
      selected: { ruleId: 'vat:R2', version: 1, extra: true },
    });
    expect(first(proof)).toBe('outputs[3].selected has an unknown key "extra"');
  });

  it('refuses unknown members beside an affected version', () => {
    const proof = entryWith('exceptions', 0, {
      affected: [{ ruleId: 'r2', version: 1, extra: true }],
    });
    expect(first(proof)).toBe('exceptions[0].affected[0] has an unknown key "extra"');
  });

  it('keeps the selected and affected references separate from id-only lists', () => {
    const proof = proofWith({
      outputs: [
        {
          ...((proofWith({}).outputs as Array<Record<string, unknown>>)[3] as object),
          selected: { ruleId: 'vat:R2', version: 2 },
        },
      ],
      exceptions: [
        {
          ...((proofWith({}).exceptions as Array<Record<string, unknown>>)[0] as object),
          affected: [{ ruleId: 'r2', version: 2 }],
        },
      ],
    });
    expect(validateProof(proof).errors).toEqual([]);
  });
});
