import { describe, expect, it } from 'vitest';
import {
  canonicalRulePayload,
  computeAssertionDigest,
  computeIdempotencyDigest,
  computeInputDigest,
  computeRuleChecksum,
  computeRuleFingerprint,
  createSigningKeyPair,
  inputLeaves,
  normalizeRuleDefinition,
  PROOF_FORMAT,
  PROOF_SECTIONS,
  proofLeafHash,
  proofLeafHashes,
  redactProof,
  sealProof,
  signProof,
  toExecutableRule,
  toStoredPayload,
  UNSALTED_SEED,
  validateProof,
  validateProofInput,
  validateRuleDefinition,
  verifyProof,
  verifyRuleChecksum,
} from '../../src/index.js';
import type { DecisionProof, JsonValue, ProofInput, RuleDefinitionInput } from '../../src/index.js';
import { lastValuesSpent, MAX_JSON_VALUES } from '../../src/values.js';
import {
  BASE_RULE,
  countValues,
  HUMAN_ASSERTION,
  proofInput,
  specError,
  withCounts,
} from '../helpers.js';
import { unsaltedSalt } from '../proof-cases.js';
import { unsalted } from '../proof-cases.js';
import type { PlainProof } from '../proof-cases.js';
import type { ProofView } from '../../src/proof/types.js';
import { NOT_REPLAYED, UNCHECKED } from '../notices.js';

/** A rule with every part the readers walk: free-form values, lists, specs, exceptions. */
const RICH_RULE: RuleDefinitionInput = {
  id: 'vat',
  version: 3,
  model: 'PROGRESSIVE_BRACKET',
  params: {
    base: 'income',
    brackets: [
      { from: 0, rate: 0 },
      { from: 1000, rate: 0.1 },
    ],
  },
  condition: { dsl: 'jsonlogic', value: { '>': [{ var: 'income' }, 0] } },
  priority: 100,
  effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
  effectiveUntil: '2026-01-01T00:00:00.000Z',
  output: 'vat',
  dimensions: { country: 'TG', regime: { anyOf: ['normal', 'reel'] }, gone: undefined },
  tags: ['vat', 'fiscal'],
  exceptions: [
    { kind: 'substitute', targets: { tags: ['vat'] }, params: { rate: 0.1, scope: [1, 2] } },
  ],
  forEach: { path: '/factures', key: 'id' },
  checksum: 'stale',
  extensions: { jurisdiction: 'NATIONAL', extra: { owner: { team: 'tax' }, flags: [1, 2] } },
};

const INPUT: ProofInput = proofInput(
  {
    dates: { effective: '2026-01-01', facture: '2026-01-01T10:00:00.000Z' },
    tags: ['a', 'b'],
    dimensions: { pays: ['FR', 'US'], secteur: 'C' },
    context: { channel: 'web', nested: { list: [1, { a: null }] } },
    assertions: { '/revenue': HUMAN_ASSERTION },
  },
  { revenue: 1000, items: [{ q: 1 }, { q: 2 }] },
);

/**
 * An unsigned proof citing `rule`, whose output value and contribution are given: a `list`
 * output (`union`) for an array value, an `object` output (`highestPriority`) otherwise.
 */
function unsignedProof(rule: RuleDefinitionInput, value: JsonValue, contribution: JsonValue) {
  const declared = Array.isArray(value)
    ? ({ type: 'list', combine: 'union' } as const)
    : ({ type: 'object', combine: 'highestPriority' } as const);
  // The trace says what the rule says: its model and its output.
  const name = rule.output ?? 'value';
  const proof: ProofView = {
    format: PROOF_FORMAT,
    requestId: 'req-1',
    evaluatedAt: '2025-06-01T00:00:00.000Z',
    sealedAt: '2025-06-01T10:00:00.000Z',
    inputDigest: computeInputDigest(INPUT, UNSALTED_SEED),
    inputSalted: false,
    timeZone: 'UTC',
    ruleSets: [],
    versions: {
      engine: '1',
      plugins: {},
      dsls: {},
      models: { [rule.model]: '1' },
      components: [],
    },
    strata: [[name]],
    rules: [
      {
        id: 'r1',
        version: 1,
        checksum: computeRuleChecksum(rule),
        ruleSet: 'local',
        priority: rule.priority,
        salt: unsaltedSalt('rules', 0),
      },
    ],
    outputs: [
      {
        name,
        ...declared,
        status: 'determined',
        value,
        contributors: ['r1'],
        pending: [],
        ...(Array.isArray(value) ? {} : { selected: { ruleId: 'r1', version: 1 } }),
        salt: unsaltedSalt('outputs', 0),
      },
    ],
    items: [],
    applied: [
      {
        ruleId: 'r1',
        version: 1,
        model: rule.model,
        output: name,
        contribution,
        status: 'determined',
        stratum: 0,
        salt: unsaltedSalt('applied', 0),
      },
    ],
    skipped: [],
    pending: [],
    exceptions: [],
    factsRead: [],
    missingFacts: [],
    readsUndeclared: [],
  };
  return proof;
}

/** The numbers 0 to `n` - 1: a union of them is themselves. */
const distinct = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** `distinct(n)` and repeats of 0 up to `length` items: their union is `distinct(n)`. */
const withRepeats = (n: number, length: number): number[] => [
  ...distinct(n),
  ...new Array<number>(length - n).fill(0),
];

/** `BASE_RULE` with `params.big` an array of `length` zeros. */
function bigRule(length: number): RuleDefinitionInput {
  return { ...BASE_RULE, params: { big: new Array<number>(length).fill(0) } };
}

/** The values of `bigRule(length)`: its own, and those of the array. */
function bigRuleValues(length: number): number {
  return countValues(bigRule(0)) + length;
}

const keys = createSigningKeyPair();

describe('a value is counted once: the spend counter', () => {
  it('rules: each function charges each value of the rule exactly once', () => {
    const expected = countValues(RICH_RULE);
    const calls: [string, () => unknown][] = [
      ['validateRuleDefinition', () => validateRuleDefinition(RICH_RULE)],
      ['normalizeRuleDefinition', () => normalizeRuleDefinition(RICH_RULE)],
      ['computeRuleChecksum', () => computeRuleChecksum(RICH_RULE)],
      ['computeRuleFingerprint', () => computeRuleFingerprint(RICH_RULE)],
      ['canonicalRulePayload', () => canonicalRulePayload(RICH_RULE)],
      ['toStoredPayload', () => toStoredPayload(RICH_RULE)],
      ['toExecutableRule', () => toExecutableRule(RICH_RULE)],
      ['verifyRuleChecksum', () => verifyRuleChecksum({ ...RICH_RULE, checksum: 'x' })],
    ];
    expect(validateRuleDefinition(RICH_RULE).issues).toEqual([]);
    for (const [name, call] of calls) {
      call();
      expect([name, lastValuesSpent()]).toEqual([name, expected]);
    }
  });

  it('proofs: read once each, the seal counted before it is added', () => {
    const rule = { ...RICH_RULE, id: 'r1', version: 1 };
    const unsigned = unsignedProof(rule, { a: [1, 2] }, { a: [1, 2] });
    // Applied, the rule fired the one exception it carries: its record, affecting nothing.
    unsigned.exceptions = [
      {
        ruleId: 'r1',
        version: 1,
        kind: 'substitute',
        affected: [],
        status: 'determined',
        stratum: 0,
        salt: unsaltedSalt('exceptions', 0),
      },
    ];
    sealProof(unsalted(unsigned));
    // The counts (the member and one per section) and the digest sealing adds are counted with
    // the content.
    expect(lastValuesSpent()).toBe(countValues(unsigned) + 1 + PROOF_SECTIONS.length + 1);
    const sealed = sealProof(unsalted(unsigned));
    for (const call of [() => validateProof(sealed), () => verifyProof(sealed)]) {
      call();
      expect(lastValuesSpent()).toBe(countValues(sealed));
    }
    const rules = [rule];
    expect(verifyProof(sealed, { rules })).toEqual({
      status: 'consistent',
      issues: ['unsigned', NOT_REPLAYED],
    });
    // The rules given are the options: they have a budget of their own, the proof's alone is
    // counted here.
    expect(lastValuesSpent()).toBe(countValues(sealed));
    // The signature signing adds, and its three members, are counted with the content.
    const signed = signProof(sealed, keys.privateKey, 'k1');
    expect(lastValuesSpent()).toBe(countValues(sealed) + 4);
    expect(countValues(signed)).toBe(countValues(sealed) + 4);
    verifyProof(signed, { trustedKeys: { k1: keys.publicKey } });
    expect(lastValuesSpent()).toBe(countValues(signed));
    // The tree (D-16): the leaves of a proof, one leaf, a redaction.
    // The signature is ignored: counted as one member, never read.
    proofLeafHashes(signed);
    expect(lastValuesSpent()).toBe(countValues({ ...signed, signature: null }));
    const leaf = { s: 'exceptions' as const, i: 0, e: sealed.exceptions[0]! };
    proofLeafHash(leaf as never, 'run-iq.proof/1');
    expect(lastValuesSpent()).toBe(countValues(leaf));
    const seed = new Uint8Array(32).fill(9);
    const salted = sealProof({ ...unsalted(unsigned), inputSalted: true }, seed);
    const redacted = redactProof(salted, (section) => section === 'applied');
    expect(lastValuesSpent()).toBe(countValues(salted));
    verifyProof(redacted);
    expect(lastValuesSpent()).toBe(countValues(redacted));
  });

  it('inputs: validated and hashed from one read, shared objects counted on every path', () => {
    let shared: JsonValue = { leaf: [1, 2] };
    for (let i = 0; i < 10; i++) shared = { l: shared, r: shared };
    const input = { ...INPUT, data: { ...INPUT.data, shared } };
    const expected = countValues(input);
    expect(expected).toBeGreaterThan(2 ** 10 * 3);
    expect(validateProofInput(input)).toEqual([]);
    expect(lastValuesSpent()).toBe(expected);
    computeInputDigest(input, UNSALTED_SEED);
    expect(lastValuesSpent()).toBe(expected);
    inputLeaves(input, UNSALTED_SEED);
    expect(lastValuesSpent()).toBe(expected);
    const request = { input, options: { requested: ['a'] } };
    computeIdempotencyDigest(request);
    expect(lastValuesSpent()).toBe(countValues(request));
    computeAssertionDigest(HUMAN_ASSERTION);
    expect(lastValuesSpent()).toBe(countValues(HUMAN_ASSERTION));
  });
});

describe(`the boundary of ${MAX_JSON_VALUES} values is the same for every function`, () => {
  it('rules: validate, normalize, checksum, fingerprint and payload agree', () => {
    const fits = bigRule(MAX_JSON_VALUES - bigRuleValues(0));
    const over = bigRule(MAX_JSON_VALUES - bigRuleValues(0) + 1);
    expect(countValues(fits.params)).toBe(MAX_JSON_VALUES - countValues(bigRule(0)) + 1);
    expect(validateRuleDefinition(fits).issues).toEqual([]);
    expect(lastValuesSpent()).toBe(MAX_JSON_VALUES);
    const tooLarge = 'params.big is too large: more than 10000000 values';
    expect(validateRuleDefinition(over).issues).toEqual([
      { path: 'params.big', message: tooLarge },
    ]);
    const calls: [string, (rule: RuleDefinitionInput) => unknown][] = [
      ['normalizeRuleDefinition', normalizeRuleDefinition],
      ['computeRuleChecksum', computeRuleChecksum],
      ['computeRuleFingerprint', computeRuleFingerprint],
      ['canonicalRulePayload', canonicalRulePayload],
    ];
    for (const [name, call] of calls) {
      expect([name, typeof call(fits)]).toEqual([
        name,
        name === 'normalizeRuleDefinition' ? 'object' : 'string',
      ]);
      expect([name, lastValuesSpent()]).toEqual([name, MAX_JSON_VALUES]);
      expect([name, specError(() => call(over)).message]).toEqual([name, tooLarge]);
    }
  }, 120_000);

  it('proofs: validateProof, sealProof and verifyProof agree at 10M and 10M + 1 values', () => {
    const skeleton = sealProof(unsalted(unsignedProof(BASE_RULE, [], [])));
    const room = MAX_JSON_VALUES - countValues(skeleton);
    const half = Math.floor(room / 2);
    const unsigned = unsignedProof(BASE_RULE, distinct(half), withRepeats(half, room - half));
    const sealed = sealProof(unsalted(unsigned));
    expect(countValues(sealed)).toBe(MAX_JSON_VALUES);
    expect(validateProof(sealed).issues).toEqual([]);
    expect(sealProof(unsalted(sealed)).digest).toBe(sealed.digest);
    expect(verifyProof(sealed)).toEqual({
      status: 'consistent',
      issues: ['unsigned', ...UNCHECKED],
    });
    expect(lastValuesSpent()).toBe(MAX_JSON_VALUES);

    const value = (sealed as PlainProof).outputs[0]?.value;
    if (!Array.isArray(value)) throw new Error('the output value is the array');
    value.push(1);
    const tooLarge = 'applied[0].contribution is too large: more than 10000000 values';
    expect(validateProof(sealed).issues).toEqual([
      { path: 'applied[0].contribution', message: tooLarge },
    ]);
    // The entries sealing salts: without them the content is read, with them it would pass.
    const entries = PROOF_SECTIONS.reduce(
      (n, section) => n + (sealed as unknown as Record<string, unknown[]>)[section]!.length,
      0,
    );
    const saltsPast = `Cannot seal the proof: the salts of its ${entries} entries would take it past 10000000 values`;
    expect(specError(() => sealProof(unsalted(sealed))).message).toBe(saltsPast);
    expect(verifyProof(sealed)).toEqual({ status: 'invalid', issues: [tooLarge] });
    // An unsigned proof of exactly 10M values cannot be sealed: its counts and digest would be
    // more. Its salts are counted by sealProof, after it is read.
    const seal = 1 + PROOF_SECTIONS.length + 1;
    const full = unsignedProof(BASE_RULE, distinct(half), withRepeats(half, room - half + seal));
    expect(countValues(full)).toBe(MAX_JSON_VALUES);
    expect(validateProof({ ...withCounts(full), digest: sealed.digest }).issues).toEqual([
      { path: 'applied[0].contribution', message: tooLarge },
    ]);
    // Without its salts it fits, with its counts and digest; its salts do not.
    const tight = unsignedProof(
      BASE_RULE,
      distinct(half),
      withRepeats(half, room - half + entries),
    );
    expect(countValues(unsalted(tight))).toBe(MAX_JSON_VALUES - seal);
    expect(specError(() => sealProof(unsalted(tight))).message).toBe(saltsPast);
    // A content past the budget by itself, without salts: the value that passes it is named.
    const over = unsignedProof(
      BASE_RULE,
      distinct(half),
      withRepeats(half, room - half + seal + 1 + entries),
    );
    expect(countValues(unsalted(over))).toBe(MAX_JSON_VALUES + 1);
    expect(specError(() => sealProof(unsalted(over))).message).toBe(
      `Cannot seal the proof: ${tooLarge}`,
    );
    // Exactly at the budget with its counts and digest, without salts: still named by its path.
    const atDigest = unsignedProof(
      BASE_RULE,
      distinct(half),
      withRepeats(half, room - half + seal + entries),
    );
    expect(countValues(unsalted(atDigest))).toBe(MAX_JSON_VALUES);
    expect(specError(() => sealProof(unsalted(atDigest))).message).toBe(
      `Cannot seal the proof: ${tooLarge}`,
    );
    // A content that fits with the salts and digest sealing adds is sealed.
    const fits = unsignedProof(BASE_RULE, distinct(half), withRepeats(half, room - half));
    expect(countValues(sealProof(unsalted(fits)))).toBe(MAX_JSON_VALUES);
  }, 120_000);

  it('whatever sealProof and signProof produce, verifyProof accepts: 9.9M values', () => {
    const third = 3_300_000;
    const rule = bigRule(third);
    const unsigned = unsignedProof(rule, distinct(third), distinct(third));
    const sealed = sealProof(unsalted(unsigned));
    expect(countValues(sealed) + countValues([rule])).toBeGreaterThan(9_900_000);
    expect(verifyProof(sealed)).toEqual({
      status: 'consistent',
      issues: ['unsigned', ...UNCHECKED],
    });
    expect(verifyProof(sealed, { rules: [rule] })).toEqual({
      status: 'consistent',
      issues: ['unsigned', NOT_REPLAYED],
    });
    const signed: DecisionProof = signProof(sealed, keys.privateKey, 'k1');
    expect(verifyProof(signed, { trustedKeys: { k1: keys.publicKey }, rules: [rule] })).toEqual({
      status: 'authentic',
      issues: [NOT_REPLAYED],
    });
  }, 120_000);
});
