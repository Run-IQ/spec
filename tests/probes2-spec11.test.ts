import { expect, it } from 'vitest';
import { computeRuleChecksum, redactProof, sealProof, verifyProof } from '../src/index.js';
import type { RuleDefinitionInput } from '../src/index.js';
import { fromHex } from './hashing.js';
import { unsalted } from './proof-cases.js';
import { traceProof } from './proof-trace.js';
import type { Entry } from './proof-builders.js';

const SEED = fromHex('f9b972f50267915261e884526c8553bdf4a353eb2e4e9e78ee65716aeceaacfb');
const rule = (id: string, extra: Partial<RuleDefinitionInput> = {}): RuleDefinitionInput => ({
  id,
  version: 1,
  model: 'M',
  params: {},
  priority: 0,
  effectiveFrom: '2025-01-01',
  ...extra,
});

function build(n: number): { proof: Record<string, unknown>; definitions: RuleDefinitionInput[] } {
  const ids = Array.from({ length: n }, (_, i) => 'A' + String(i).padStart(6, '0'));
  const definitions: RuleDefinitionInput[] = [
    ...ids.map((id) => rule(id, {})),
    rule('X', {
      model: '@run-iq/exception',
      priority: 1,
      exceptions: [{ kind: 'shortCircuit', output: 'value', value: 1 }],
    }),
  ];
  const proof = traceProof({
    output: {
      type: 'number',
      combine: 'sum',
      status: 'undetermined',
      contributors: [],
      pending: ['X', ...ids],
    },
    rules: definitions.map((definition) => ({ id: definition.id, priority: definition.priority })),
    pending: [
      ...ids.map((id) => ({
        ruleId: id,
        output: 'value',
        reason: 'PENDING_CARRIER',
        detail: 'x',
        carrier: { ruleId: 'X', version: 1 },
      })),
      { ruleId: 'X', reason: 'UNDETERMINED', detail: 'x', fired: false, shortCircuits: ['value'] },
    ],
  });
  for (const entry of proof.rules as Entry[]) {
    const definition = definitions.find((candidate) => candidate.id === String(entry.id));
    if (definition !== undefined) entry.checksum = computeRuleChecksum(definition);
  }
  return { proof, definitions };
}

it('redaction: hiding the carrier lifts the carrier-selection check only', () => {
  const { proof, definitions } = build(1);
  const sealed = sealProof({ ...unsalted(proof), inputSalted: true }, SEED);
  expect(verifyProof(sealed, { rules: definitions }).status).not.toBe('invalid');

  const carrierIndex = sealed.pending.findIndex(
    (entry) => !('redacted' in entry) && entry.ruleId === 'X',
  );
  expect(carrierIndex).toBe(1);
  const hiddenCarrier = redactProof(
    sealed,
    (section, index) => section === 'pending' && index === carrierIndex,
  );
  const lifted = verifyProof(hiddenCarrier, { rules: definitions });
  expect(lifted.status).not.toBe('invalid');
  expect(lifted.issues).toContain('check lifted: carrier selects its target (pending redacted)');

  const hiddenTarget = redactProof(
    sealed,
    (section, index) => section === 'pending' && index === 0,
  );
  expect(verifyProof(hiddenTarget, { rules: definitions }).status).not.toBe('invalid');
});

it('cost', () => {
  for (const n of [1000, 2000, 4000, 8000]) {
    const { proof, definitions } = build(n);
    const sealed = sealProof({ ...unsalted(proof), inputSalted: true }, SEED);
    expect(verifyProof(sealed, { rules: definitions }).status).not.toBe('invalid');
  }
}, 300_000);
