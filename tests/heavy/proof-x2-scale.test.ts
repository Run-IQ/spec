import { expect, it } from 'vitest';
import { sealProof, verifyProof } from '../../src/index.js';
import type { ProofView } from '../../src/proof/types.js';
import { unsalted } from '../proof-cases.js';

const pad = (i: number): string => String(i).padStart(6, '0');
const salt = 'a'.repeat(32);
const affectedCount = 1_000;
const appliedTargetCount = 98_000;

type Order = number[];

const orders: Order[] = [
  Array.from({ length: affectedCount }, (_, i) => i),
  Array.from({ length: affectedCount }, (_, i) => affectedCount - i - 1),
  Array.from({ length: affectedCount }, (_, i) => (i * 17) % affectedCount),
  Array.from({ length: affectedCount }, (_, i) => (i * 997) % affectedCount),
];

function scaledProof(order: Order): ProofView {
  const appliedTargets = Array.from({ length: appliedTargetCount }, (_, i) => `r${pad(i)}`);
  const affectedTargets = Array.from(
    { length: affectedCount },
    (_, i) => `r${pad(appliedTargetCount + i)}`,
  );
  const carrierIds = Array.from({ length: affectedCount }, (_, i) => `x${pad(i)}`);
  const rules = [
    ...appliedTargets.map((id) => ({
      id,
      version: 1,
      checksum: 'b'.repeat(64),
      ruleSet: 'local',
      priority: 0,
      salt,
    })),
    ...affectedTargets.flatMap((id) =>
      [1, 2].map((version) => ({
        id,
        version,
        checksum: 'b'.repeat(64),
        ruleSet: 'local',
        priority: 0,
        salt,
      })),
    ),
    ...carrierIds.map((id, rank) => ({
      id,
      version: 1,
      checksum: 'b'.repeat(64),
      ruleSet: 'local',
      priority: affectedCount - order.indexOf(rank),
      salt,
    })),
  ];
  const applied = [
    ...appliedTargets.map((ruleId) => ({
      ruleId,
      version: 1,
      model: 'M',
      output: 'value',
      contribution: 1,
      status: 'determined' as const,
      stratum: 0,
      salt,
    })),
    ...carrierIds.map((ruleId) => ({
      ruleId,
      version: 1,
      model: 'M',
      output: 'value',
      contribution: 0,
      status: 'determined' as const,
      stratum: 0,
      salt,
    })),
  ];
  const skipped = affectedTargets.flatMap((ruleId) =>
    [1, 2].map((version) => ({
      ruleId,
      version,
      output: 'value',
      reason: 'INHIBITED',
      status: 'determined' as const,
      stratum: 0,
      salt,
    })),
  );
  const exceptions = order.map((targetIndex) => ({
    ruleId: `x${pad(targetIndex)}`,
    version: 1,
    kind: 'inhibit' as const,
    affected: [
      { ruleId: affectedTargets[targetIndex]!, version: 1 },
      { ruleId: affectedTargets[targetIndex]!, version: 2 },
    ],
    status: 'determined' as const,
    stratum: 0,
    salt,
  }));
  const contributors = [...order.map((i) => carrierIds[i]!), ...appliedTargets];
  return {
    format: 'run-iq.proof/1',
    requestId: 'x2-scale',
    evaluatedAt: null,
    sealedAt: '2026-01-01T00:00:00.000Z',
    inputDigest: 'a'.repeat(64),
    inputSalted: false,
    timeZone: 'UTC',
    ruleSets: [],
    versions: { engine: '1', plugins: {}, dsls: {}, models: { M: '1' }, components: [] },
    strata: [['value']],
    rules,
    outputs: [
      {
        name: 'value',
        type: 'number',
        combine: 'sum',
        status: 'determined',
        value: appliedTargetCount,
        contributors,
        pending: [],
        salt,
      },
    ],
    items: [],
    applied,
    skipped,
    pending: [],
    exceptions,
    factsRead: [],
    missingFacts: [],
    readsUndeclared: [],
  };
}

it('checks 100k decisions and 1k two-version exceptions in four orders', () => {
  const started = performance.now();
  for (const order of orders) {
    const proof = sealProof(unsalted(scaledProof(order)));
    expect(verifyProof(proof).status).toBe('consistent');
  }
  const elapsed = performance.now() - started;
  expect(elapsed, `x2 scale measured ${Math.round(elapsed)}ms (bound 120000ms)`).toBeLessThan(
    120_000,
  );
}, 1_800_000);
