import { describe, expect, it } from 'vitest';
import {
  computeRuleChecksum,
  normalizeRuleDefinition,
  sealProof,
  validateProof,
  verifyProof,
} from '../src/index.js';
import type { JsonValue, RuleDefinitionInput, UnsignedProof } from '../src/index.js';
import { carrierRuleFindings } from '../src/proof/carrier-rules.js';
import { completenessProblems } from '../src/proof/completeness.js';
import { contextOf } from '../src/proof/consistency.js';
import type { ProofView } from '../src/proof/types.js';
import { entries, ruleA, unsaltedSalt } from './proof-cases.js';
import { outputProof, problems, withEntry, withSection } from './proof-builders.js';
import { traceProof } from './proof-trace.js';
import type { Trace } from './proof-trace.js';
import type { Content, Entry, OutputPart } from './proof-builders.js';
import { unsalted } from './proof-cases.js';
import { withCounts } from './helpers.js';
import { withoutDefinitionChecks } from './notices.js';
import { handSealed } from './helpers.js';

/**
 * A proof of one output `value` fed by `r0`, `r1`… with `contributions` (priority `winner` for
 * `r0`, 0 for the others), and one rule `w@1` of priority `waiting` pending for it (a missing
 * fact).
 */
function withPending(
  output: OutputPart,
  contributions: JsonValue[],
  winner = 0,
  waiting = 0,
): Content {
  const proof: Content = { ...outputProof({ ...output, pending: ['w'] }, contributions) };
  const rules = (proof.rules as Entry[]).map((rule, i) =>
    i === 0 ? { ...rule, priority: winner } : rule,
  );
  const w = { id: 'w', version: 1, checksum: 'b'.repeat(64), ruleSet: 'local', priority: waiting };
  proof.rules = [...rules, w].map((rule, i) => ({ ...rule, salt: unsaltedSalt('rules', i) }));
  proof.pending = [
    {
      ruleId: 'w',
      version: 1,
      output: 'value',
      reason: 'UNDETERMINED',
      detail: 'missing /x',
      missing: ['/x'],
      stratum: 0,
      salt: unsaltedSalt('pending', 0),
    },
  ];
  return proof;
}

describe('completeness (D-7, table of 9M2): a pending rule makes its output undetermined', () => {
  it('matches a highestPriority winner by id and version', () => {
    const step = (version: number) => ({
      ruleId: 'R',
      version,
      model: 'M',
      output: 'value',
      contribution: 1,
      status: 'determined' as const,
      stratum: 0,
      salt: 'a'.repeat(32),
    });
    const pending = {
      ruleId: 'P',
      version: 1,
      output: 'value',
      reason: 'UNDETERMINED',
      detail: 'missing /x',
      missing: ['/x'],
      stratum: 0,
      salt: 'b'.repeat(32),
    };
    const target = {
      cite: () => 'value',
      declaration: { type: 'number' as const, combine: 'highestPriority' as const },
      status: 'determined' as const,
      value: 1,
      contributors: ['R'],
      selected: { ruleId: 'R', version: 1 },
      steps: [step(2), step(1)],
      whole: true,
      place: { output: 'value' },
    };
    const feed = {
      steps: target.steps,
      pending: ['P'],
      waiting: [pending],
      shortCircuits: [],
      candidates: -1,
      tie: false,
    };
    const standings = new Map([
      ['R@1', { precedence: 0, priority: 1, ruleSet: 'local', id: 'R', version: 1 }],
      ['R@2', { precedence: 0, priority: 3, ruleSet: 'local', id: 'R', version: 2 }],
      ['P@1', { precedence: 0, priority: 2, ruleSet: 'local', id: 'P', version: 1 }],
    ]);
    expect(completenessProblems(target, feed, standings)).toEqual([
      'settled output with pending rules: value',
    ]);
  });

  it('a pending short circuit is an undetermined cause without an output member', () => {
    const content = withPending({ type: 'number', combine: 'sum', status: 'undetermined' }, [1]);
    content.pending = [
      {
        ...(content.pending as Entry[])[0],
        output: undefined,
        fired: false,
        shortCircuits: ['value'],
      },
    ];
    expect(problems(content)).toEqual([]);
  });

  it.each([
    ['any', true, [true]],
    ['all', false, [false]],
    ['highestPriority', 1, [1]],
  ])(
    'a pending short circuit is not settled by a decisive %s contribution without an imposed value',
    (combine, value, contributions) => {
      const content = withPending(
        {
          type: combine === 'highestPriority' ? 'number' : 'boolean',
          combine,
          value,
          contributors: ['r0'],
          ...(combine === 'highestPriority' ? { selected: { ruleId: 'r0', version: 1 } } : {}),
        } as OutputPart,
        contributions,
        combine === 'highestPriority' ? 5 : 0,
      );
      content.pending = [
        {
          ...(content.pending as Entry[])[0],
          output: undefined,
          fired: false,
          shortCircuits: ['value'],
        },
      ];
      expect(problems(content)).toEqual(['settled output with pending rules: value']);
    },
  );

  it('a lower pending short circuit is settled by an imposed output, an equal one is not', () => {
    const imposed = (
      pendingId: string,
      pendingPriority: number,
      pendingRuleSet = 'local',
    ): Content => {
      const proof = outputProof(
        { type: 'number', combine: 'sum', value: 1, contributors: ['z'], pending: [pendingId] },
        [1],
      ) as unknown as Content;
      const ids = [
        pendingId.includes(':') ? pendingId.slice(pendingId.indexOf(':') + 1) : pendingId,
        'z',
      ].sort();
      proof.rules = ids.map((id, i) => ({
        id,
        version: 1,
        checksum: 'b'.repeat(64),
        ruleSet:
          id === (pendingId.includes(':') ? pendingId.slice(pendingId.indexOf(':') + 1) : pendingId)
            ? pendingRuleSet
            : 'local',
        priority:
          id === (pendingId.includes(':') ? pendingId.slice(pendingId.indexOf(':') + 1) : pendingId)
            ? pendingPriority
            : 0,
        salt: unsaltedSalt('rules', i),
      }));
      proof.applied = [{ ...(proof.applied as Entry[])[0], ruleId: 'z' }];
      proof.exceptions = [
        {
          ruleId: 'z',
          version: 1,
          kind: 'shortCircuit',
          output: 'value',
          affected: [],
          status: 'determined',
          stratum: 0,
          salt: unsaltedSalt('exceptions', 0),
        },
      ];
      proof.pending = [
        {
          ruleId: pendingId,
          version: 1,
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          missing: [],
          fired: false,
          shortCircuits: ['value'],
          stratum: 0,
          salt: unsaltedSalt('pending', 0),
        },
      ];
      if (pendingRuleSet !== 'local') {
        proof.ruleSets = [
          { kind: 'pack', id: pendingRuleSet, version: '1', digest: 'c'.repeat(64) },
          { kind: 'local' },
        ];
      }
      return proof;
    };
    expect(problems(imposed('lower', -1))).toEqual([]);
    expect(problems(imposed('a', 0))).toEqual(['settled output with pending rules: value']);
    expect(problems(imposed('zz', 0))).toEqual(['settled output with pending rules: value']);
    expect(problems(imposed('pack:p', 0, 'pack'))).toContain(
      'settled output with pending rules: value',
    );
  });

  it('lists a rule with both output meanings once', () => {
    const content = withPending({ type: 'number', combine: 'sum', status: 'undetermined' }, [1]);
    content.pending = [
      {
        ...(content.pending as Entry[])[0],
        output: 'value',
        fired: false,
        shortCircuits: ['value'],
      },
    ];
    expect(problems(content)).toEqual([]);
  });

  it('feeds every short-circuit name as a cause', () => {
    const content = traceProof({
      output: {
        type: 'number',
        combine: 'sum',
        status: 'undetermined',
        contributors: [],
        pending: ['s'],
      },
      outputs: [
        {
          name: 'other',
          type: 'number',
          combine: 'sum',
          status: 'undetermined',
          contributors: [],
          pending: ['s'],
        },
      ],
      rules: [{ id: 's' }],
      pending: [
        {
          ruleId: 's',
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          fired: false,
          shortCircuits: ['other', 'value'],
        },
      ],
    });
    expect(problems(content)).toEqual([]);
  });

  it('verifies a short-circuit cause with and without rules', () => {
    const trace = traceProof({
      output: {
        type: 'number',
        combine: 'sum',
        status: 'undetermined',
        contributors: [],
        pending: ['X'],
      },
      rules: [{ id: 'X' }],
      pending: [
        {
          ruleId: 'X',
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          fired: false,
          shortCircuits: ['value'],
        },
      ],
    });
    const noRules = verifyProof(handSealed(trace));
    expect(withoutDefinitionChecks(noRules.issues)).toEqual(['unsigned']);

    const rule: RuleDefinitionInput = {
      id: 'X',
      version: 1,
      model: '@run-iq/exception',
      params: {},
      priority: 0,
      effectiveFrom: '2025-01-01',
      exceptions: [{ kind: 'shortCircuit', output: 'value', value: 1 }],
    };
    const withRule = {
      ...trace,
      rules: (trace.rules as Entry[]).map((entry) => ({
        ...entry,
        checksum: computeRuleChecksum(rule),
      })),
    };
    const given = verifyProof(handSealed(withRule), { rules: [rule] });
    expect(withoutDefinitionChecks(given.issues)).toEqual(['unsigned']);
  });

  const definition = (exceptions: RuleDefinitionInput['exceptions']): RuleDefinitionInput => ({
    ...ruleA,
    id: 'X',
    model: '@run-iq/exception',
    exceptions,
  });
  const proof = (rule: RuleDefinitionInput, shortCircuits?: string[], fired = false) => {
    const normalized = normalizeRuleDefinition(rule);
    const content = traceProof({
      output: {
        type: 'number',
        combine: 'sum',
        status: 'undetermined',
        contributors: [],
        pending: fired ? [] : ['X'],
      },
      outputs: [
        {
          name: 'other',
          type: 'number',
          combine: 'sum',
          status: 'undetermined',
          contributors: [],
          pending: fired ? [] : ['X'],
        },
      ],
      rules: [{ id: 'X', priority: 1 }],
      pending: [
        {
          ruleId: 'X',
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          fired,
          ...(shortCircuits === undefined ? {} : { shortCircuits }),
        },
      ],
      exceptions: fired
        ? (normalized.exceptions ?? []).map((exception) => ({
            ruleId: 'X',
            kind: exception.kind,
            ...(exception.kind === 'shortCircuit' ? { output: exception.output } : {}),
            affected: [],
          }))
        : [],
    });
    (content.rules as Entry[])[0]!.checksum = computeRuleChecksum(rule);
    return verifyProof(handSealed(content), { rules: [rule] });
  };

  it('requires pending shortCircuits to match every short-circuit exception', () => {
    const value = { kind: 'shortCircuit' as const, output: 'value', value: 1 };
    const other = { kind: 'shortCircuit' as const, output: 'other', value: 2 };

    expect(proof(definition([value]))).toHaveProperty('status', 'invalid');
    expect(proof(definition([value])).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
    expect(proof(definition([value, other]), ['value']).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
    expect(proof(definition([value]), ['other', 'value']).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
    expect(
      withoutDefinitionChecks(proof(definition([value, other]), ['other', 'value']).issues),
    ).toEqual(['unsigned']);
  });

  it('accepts one shortCircuits name for duplicate short-circuit exceptions', () => {
    const value = { kind: 'shortCircuit' as const, output: 'value', value: 1 };
    const other = { kind: 'shortCircuit' as const, output: 'other', value: 2 };
    expect(
      withoutDefinitionChecks(proof(definition([value, value, other]), ['other', 'value']).issues),
    ).toEqual(['unsigned']);
  });

  it('refuses an extra pending shortCircuits name', () => {
    const value = { kind: 'shortCircuit' as const, output: 'value', value: 1 };
    expect(proof(definition([value]), ['value', 'zzz']).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
  });

  it('refuses shortCircuits when a carrier defines only an inhibit', () => {
    const inhibit = { kind: 'inhibit' as const, targets: { ids: ['T'] } };
    expect(proof(definition([inhibit]), ['value']).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
  });

  it('refuses a pending shortCircuits name different from the definition', () => {
    const value = { kind: 'shortCircuit' as const, output: 'value', value: 1 };
    expect(proof(definition([value]), ['other']).issues).toContain(
      'shortCircuits differ from its definition: X@1',
    );
  });

  it('accepts a qualified shortCircuits name for a pack carrier', () => {
    const definition: RuleDefinitionInput = {
      ...ruleA,
      id: 'X',
      ruleSet: 'pack',
      model: '@run-iq/exception',
      exceptions: [{ kind: 'shortCircuit', output: 'value', value: 1 }],
    };
    const content = traceProof({
      output: {
        name: 'pack:value',
        type: 'number',
        combine: 'sum',
        status: 'undetermined',
        pending: ['pack:X'],
      },
      ruleSets: [
        { kind: 'pack', id: 'pack', version: '1', digest: 'c'.repeat(64) },
        { kind: 'local' },
      ],
      rules: [{ id: 'pack:X', priority: 1 }],
      pending: [
        {
          ruleId: 'pack:X',
          output: 'pack:value',
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          fired: false,
          shortCircuits: ['pack:value'],
        },
      ],
    });
    (content.rules as Entry[])[0]!.checksum = computeRuleChecksum(definition);
    expect(
      withoutDefinitionChecks(verifyProof(handSealed(content), { rules: [definition] }).issues),
    ).toEqual(['unsigned']);
  });

  it('does not compare shortCircuits for a fired pending carrier', () => {
    const value = { kind: 'shortCircuit' as const, output: 'value', value: 1 };
    const content = traceProof({
      output: { type: 'number', combine: 'sum', status: 'undetermined' },
      rules: [{ id: 'X', priority: 1 }],
      pending: [{ ruleId: 'X', reason: 'UNDETERMINED', detail: 'x', fired: true }],
      exceptions: [{ ruleId: 'X', kind: 'shortCircuit', output: 'value', affected: [] }],
    });
    const normalized = new Map([['X@1', normalizeRuleDefinition(definition([value]))]]);
    const found: string[] = [];
    carrierRuleFindings(
      content as unknown as ProofView,
      normalized,
      contextOf(content as unknown as ProofView),
      (message) => found.push(message),
    );
    expect(found).toEqual([]);
  });

  it('accepts an omitted or output-independent shortCircuits list, but cites unknown outputs', () => {
    const base = traceProof({
      output: { type: 'number', combine: 'sum', value: 1, contributors: ['A'], pending: ['X'] },
      rules: [{ id: 'A' }, { id: 'X' }],
      steps: [{ ruleId: 'A', contribution: 1 }],
      pending: [
        { ruleId: 'X', output: 'value', reason: 'UNDETERMINED', detail: 'd', fired: false },
      ],
    });
    expect(problems(base)).toEqual(['settled output with pending rules: value']);
    const omitted = traceProof({
      output: { type: 'number', combine: 'sum', value: 1, contributors: ['A'], pending: ['X'] },
      rules: [{ id: 'A' }, { id: 'X' }],
      steps: [{ ruleId: 'A', contribution: 1 }],
      pending: [
        {
          ruleId: 'X',
          reason: 'UNDETERMINED',
          detail: 'd',
          fired: false,
          shortCircuits: ['value'],
        },
      ],
    });
    expect(problems(omitted)).toEqual(['settled output with pending rules: value']);
    const extra = traceProof({
      output: { type: 'number', combine: 'sum', value: 1, contributors: ['A'] },
      rules: [{ id: 'A' }, { id: 'X' }],
      steps: [{ ruleId: 'A', contribution: 1 }],
      pending: [
        {
          ruleId: 'X',
          reason: 'UNDETERMINED',
          detail: 'd',
          fired: false,
          shortCircuits: ['other'],
        },
      ],
    });
    expect(problems(extra)).toContain('cited output not listed: other');
  });

  it('feeds every named short-circuit output and keeps ordinary pending rules', () => {
    const content: Content = {
      ...outputProof({ type: 'boolean', combine: 'any', value: true, contributors: ['r0'] }, [
        true,
      ]),
      outputs: [
        {
          ...(outputProof({ type: 'boolean', combine: 'any', value: true }, [true])
            .outputs[0] as unknown as Entry),
          name: 'value',
        },
        {
          name: 'other',
          type: 'boolean',
          combine: 'any',
          value: true,
          contributors: ['r1'],
          pending: ['x'],
          status: 'determined',
          salt: unsaltedSalt('outputs', 1),
        },
      ],
      rules: [
        {
          id: 'r0',
          version: 1,
          checksum: 'b'.repeat(64),
          ruleSet: 'local',
          priority: 0,
          salt: unsaltedSalt('rules', 0),
        },
        {
          id: 'r1',
          version: 1,
          checksum: 'b'.repeat(64),
          ruleSet: 'local',
          priority: 0,
          salt: unsaltedSalt('rules', 1),
        },
        {
          id: 'x',
          version: 1,
          checksum: 'b'.repeat(64),
          ruleSet: 'local',
          priority: -1,
          salt: unsaltedSalt('rules', 2),
        },
      ],
      applied: [
        ...(outputProof({ type: 'boolean', combine: 'any', value: true }, [true])
          .applied as unknown as Entry[]),
      ],
      pending: [
        {
          ruleId: 's',
          version: 1,
          reason: 'UNDETERMINED',
          detail: 'carrier pending',
          missing: [],
          fired: false,
          shortCircuits: ['other', 'value'],
          stratum: 0,
          salt: unsaltedSalt('pending', 0),
        },
        {
          ruleId: 'x',
          version: 1,
          output: 'other',
          reason: 'UNDETERMINED',
          detail: 'ordinary pending',
          missing: [],
          stratum: 0,
          salt: unsaltedSalt('pending', 1),
        },
      ],
      items: [],
      skipped: [],
      exceptions: [],
      factsRead: [],
      missingFacts: [],
      readsUndeclared: [],
    };
    // The list is sorted and both outputs are cited, while the ordinary pending rule remains a
    // pending cause after an imposed value is added by the short-circuit carrier.
    expect(problems(content)).toContain('settled output with pending rules: other');
  });

  it('keeps ordinary pending rules when an imposed value settles a short circuit', () => {
    const trace: Trace = {
      output: {
        type: 'number',
        combine: 'sum',
        value: 1,
        contributors: ['S'],
        pending: ['P', 'X'],
      },
      rules: [
        { id: 'S', priority: 5 },
        { id: 'P', priority: 0 },
        { id: 'X', priority: -1 },
      ],
      steps: [{ ruleId: 'S', contribution: 1 }],
      pending: [
        {
          ruleId: 'P',
          reason: 'UNDETERMINED',
          detail: 'short circuit pending',
          fired: false,
          shortCircuits: ['value'],
        },
        { ruleId: 'X', output: 'value', reason: 'UNDETERMINED', detail: 'ordinary pending' },
      ],
      exceptions: [{ ruleId: 'S', kind: 'shortCircuit', output: 'value', affected: [] }],
    };
    expect(problems(traceProof(trace))).toContain('settled output with pending rules: value');
  });

  it('keeps an unknown standing conservative', () => {
    const content = withPending({ type: 'number', combine: 'sum', value: 1 }, [1]);
    content.rules = (content.rules as Entry[]).filter((rule) => rule.id === 'r0');
    content.pending = [
      {
        ...(content.pending as Entry[])[0],
        output: undefined,
        fired: false,
        shortCircuits: ['value'],
      },
    ];
    content.exceptions = [
      {
        ruleId: 'r0',
        version: 1,
        kind: 'shortCircuit',
        output: 'value',
        affected: [],
        status: 'determined',
        stratum: 0,
        salt: unsaltedSalt('exceptions', 0),
      },
    ];
    expect(problems(content)).toContain('settled output with pending rules: value');
  });

  it('requires shortCircuits to be sorted and unique', () => {
    const content = withPending({ type: 'number', combine: 'sum', status: 'undetermined' }, [1]);
    content.pending = [
      {
        ...(content.pending as Entry[])[0],
        output: undefined,
        fired: false,
        shortCircuits: ['z', 'a'],
      },
    ];
    expect(problems(content)).toContain('pending[0].shortCircuits not sorted at 1');
    content.pending = [
      {
        ...(content.pending as Entry[])[0],
        shortCircuits: ['a', 'a'],
      },
    ];
    expect(problems(content)).toContain('pending[0].shortCircuits repeats a');
  });

  it('refuses an undetermined output without a cause: no pending rule, not an empty all', () => {
    const content = withEntry('outputs', 2, { status: 'undetermined', value: undefined });
    expect(problems(content)).toEqual(['undetermined output without a cause: value']);
  });

  it('refuses an undetermined item without a cause', () => {
    const content = { ...withEntry('items', 1, { pending: [] }), pending: [] };
    expect(problems(content)).toEqual([
      'undetermined output without a cause: kids at /enfants/@c9',
    ]);
  });

  it('an all no rule reached, without empty, is undetermined by itself', () => {
    const all = outputProof({ type: 'boolean', combine: 'all', status: 'undetermined' });
    expect(problems({ ...all })).toEqual([]);
  });

  it('refuses a settled output or item that a pending rule feeds', () => {
    const sum = withPending({ type: 'number', combine: 'sum', value: 1 }, [1]);
    expect(problems(sum)).toEqual(['settled output with pending rules: value']);
    const undetermined = withPending(
      { type: 'number', combine: 'sum', status: 'undetermined' },
      [1],
    );
    expect(problems(undetermined)).toEqual([]);
    const items = withEntry('items', 1, { status: 'determined', value: '0', bounds: undefined });
    const content = {
      ...items,
      outputs: entries('outputs').map((o, i) => (i === 0 ? { ...o, status: 'determined' } : o)),
    };
    expect(problems(content)).toEqual(['settled output with pending rules: kids at /enfants/@c9']);
  });

  it('except an any with a true contribution and an all with a false one', () => {
    const any = (value: boolean, contributions: boolean[]) =>
      withPending({ type: 'boolean', combine: 'any', value }, contributions);
    expect(problems(any(true, [false, true]))).toEqual([]);
    expect(problems(any(false, [false]))).toEqual(['settled output with pending rules: value']);
    const all = (value: boolean, contributions: boolean[]) =>
      withPending({ type: 'boolean', combine: 'all', value }, contributions);
    expect(problems(all(false, [true, false]))).toEqual([]);
    expect(problems(all(true, [true]))).toEqual(['settled output with pending rules: value']);
  });

  it('a highestPriority is settled only when its winner outranks every pending rule', () => {
    const highest: OutputPart = {
      type: 'number',
      combine: 'highestPriority',
      value: 1,
      selected: { ruleId: 'r0', version: 1 },
    };
    // The priorities are in the proof: sealProof and verifyProof decide without the rules.
    expect(problems(withPending(highest, [1], 5000, 1000))).toEqual([]);
    expect(problems(withPending(highest, [1], -1, -2.5))).toEqual([]);
    for (const [winner, waiting] of [
      [5000, 5000],
      [5000, 6000],
      [0, 0.5],
    ] as const) {
      expect(problems(withPending(highest, [1], winner, waiting))).toEqual([
        'settled output with pending rules: value',
      ]);
    }
    const undetermined = { ...highest, status: 'undetermined' as const };
    delete undetermined.value;
    delete undetermined.selected;
    expect(problems(withPending(undetermined, [1], 5000, 6000))).toEqual([]);
  });

  it('given the rules, each recorded priority is that of its definition', () => {
    const definition = (id: string, priority: number): RuleDefinitionInput => ({
      ...ruleA,
      model: 'M',
      id,
      priority,
    });
    const highest: OutputPart = {
      type: 'number',
      combine: 'highestPriority',
      value: 1,
      selected: { ruleId: 'r0', version: 1 },
    };
    const content = withPending(highest, [1], 5000, 1000);
    const proofWith = (rules: RuleDefinitionInput[]) => {
      const listed = (content.rules as Entry[]).map((ref, i) => ({
        ...ref,
        checksum: computeRuleChecksum(rules[i]!),
      }));
      return sealProof(
        unsalted({
          ...content,
          evaluatedAt: '2025-06-01',
          rules: listed,
        } as unknown as UnsignedProof),
      );
    };
    const honest = [definition('r0', 5000), definition('w', 1000)];
    expect(
      withoutDefinitionChecks(verifyProof(proofWith(honest), { rules: honest }).issues),
    ).toEqual(['unsigned']);
    // The definition of w says 6000: the proof recorded 1000, which hid its precedence.
    const hidden = [definition('r0', 5000), definition('w', 6000)];
    const found = verifyProof(proofWith(hidden), { rules: hidden });
    expect(found.status).toBe('invalid');
    expect(withoutDefinitionChecks(found.issues)).toEqual([
      'unsigned',
      'rule priority mismatch: w@1',
    ]);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a text', '1'],
    ['null', null],
  ])('refuses a recorded priority that is %s', (_name, priority) => {
    const content = withEntry('rules', 0, { priority });
    expect(validateProof({ ...withCounts(content), digest: '0'.repeat(64) }).issues).toEqual([
      { path: 'rules[0].priority', message: 'rules[0].priority must be a finite number' },
    ]);
  });

  it('the priorities enter the digest (vector frozen with an RFC 8785 implementation)', () => {
    // A proof core can produce: r0 (priority 7) wins; r1 (priority -3) applied below it.
    const highest: OutputPart = {
      type: 'number',
      combine: 'highestPriority',
      value: 2,
      contributors: ['r0'],
      selected: { ruleId: 'r0', version: 1 },
    };
    const content = outputProof(highest, [2, 2]);
    content.rules[0]!.priority = 7;
    content.rules[1]!.priority = -3;
    // The tree digest of the content (D-16), by an independent Python implementation of JCS
    // and of the proof tree (refrozen in Task 9K1, from the sha256 of the canonical text; again
    // in its review, the header committing to the counts of the sections).
    const FROZEN = 'f9654e54d8e168d4f85ff0f4649097cc66295b78b375191ce8b699f32ccb0fa9';
    expect(sealProof(unsalted(content)).digest).toBe(FROZEN);
    content.rules[1]!.priority = -4;
    expect(sealProof(unsalted(content)).digest).not.toBe(FROZEN);
  });

  it('given the rules, a recorded -0 is the priority 0 of a definition', () => {
    const content = outputProof({ type: 'number', combine: 'sum', value: 1 }, [1]);
    const rule: RuleDefinitionInput = { ...ruleA, model: 'M', id: 'r0', priority: 0 };
    content.rules[0] = { ...content.rules[0]!, checksum: computeRuleChecksum(rule), priority: -0 };
    content.evaluatedAt = '2025-06-01';
    expect(
      withoutDefinitionChecks(verifyProof(sealProof(unsalted(content)), { rules: [rule] }).issues),
    ).toEqual(['unsigned']);
  });

  it('refuses a rule without its priority', () => {
    const content = withEntry('rules', 0, { priority: undefined });
    expect(validateProof({ ...withCounts(content), digest: '0'.repeat(64) }).issues).toEqual([
      { path: 'rules[0].priority', message: 'rules[0].priority is required' },
    ]);
  });
});

describe('exceptions (D-7): the decisions they affect are at least as strong', () => {
  it('refuses a skip weaker than the exception that inhibited it', () => {
    expect(problems(withEntry('exceptions', 0, { status: 'provisional' }))).toEqual([
      'decision weaker than the exception that affected it: r2@2',
    ]);
  });

  it('an exception at a subject affects the decisions under it only', () => {
    const at = (subject: string, status = 'provisional'): Content =>
      traceProof({
        output: { type: 'number', combine: 'sum', value: 0, status: 'provisional' },
        provisional: true,
        rules: [{ id: 'A' }, { id: 'X' }],
        skipped: [{ ruleId: 'A', subject: '/e/@1', output: 'value', reason: 'INHIBITED', status }],
        exceptions: [
          {
            ruleId: 'X',
            kind: 'inhibit',
            affected: [{ ruleId: 'A', subject }],
            status: 'provisional',
          },
        ],
      });
    expect(problems(at('/e/@1'))).toEqual([]);
    expect(problems(at('/e'))).toEqual([]);
    expect(problems(at('/e/@2'))).toEqual([
      'affected rule not inhibited by X@1: A@1 at /e/@2',
      'inhibited without an exception: A@1 at /e/@1',
    ]);
    expect(problems(at('/e', 'determined'))).toEqual([
      'output status stronger than its causes: value',
      'decision weaker than the exception that affected it: A@1 at /e/@1',
    ]);
  });

  it('refuses an exception whose status is not that of its carrier applied', () => {
    const carried = {
      ruleId: 'r1',
      version: 1,
      kind: 'inhibit',
      affected: [],
      status: 'provisional',
      stratum: 0,
    };
    const list = [carried, entries('exceptions')[0]!];
    expect(problems(withSection('exceptions', list))).toEqual([
      "exception status differs from its carrier's decision: r1@1",
    ]);
    expect(
      problems(withSection('exceptions', [{ ...carried, status: 'determined' }, list[1]!])),
    ).toEqual([]);
  });
});

describe('items of a per output are the elements of its collection', () => {
  const per = (pattern: string, subject: string): Content => {
    const proof: Content = {
      ...outputProof({ type: 'decimal', combine: 'sum', per: pattern }),
    };
    proof.items = [
      {
        output: 'value',
        subject,
        status: 'determined',
        value: '0',
        contributors: [],
        pending: [],
        salt: unsaltedSalt('items', 0),
      },
    ];
    return proof;
  };

  it.each([
    ['/e', '/e/@1'],
    ['/e', '/e/@~1x'],
    ['/f/*/e', '/f/@a/e/@1'],
  ])('per %s takes %s', (pattern, subject) => {
    expect(problems(per(pattern, subject))).toEqual([]);
  });

  it.each([
    ['/e', '/f/@1'],
    ['/e', '/e'],
    ['/e', '/e/1'],
    ['/e', '/e/@1/x'],
    ['/e', '/e/@1/@2'],
    ['/e', '/e/!group=a'],
    ['/f/*/e', '/f/@a/e'],
    ['/f/*/e', '/f/a/e/@1'],
    ['/f/*/e', '/f/@a/g/@1'],
  ])('per %s refuses %s', (pattern, subject) => {
    expect(problems(per(pattern, subject))).toEqual([
      `item outside its per collection: value at ${subject}`,
    ]);
  });
});

describe('every listed rule is decided (D-8)', () => {
  it('refuses a rule neither applied, skipped, pending nor the carrier of an exception', () => {
    const listed = entries('rules');
    const z = { id: 'z', version: 1, checksum: 'c'.repeat(64), ruleSet: 'local', priority: 0 };
    // After the local rules, before those of the packs.
    const rules = [...listed.slice(0, 4), z, ...listed.slice(4)];
    expect(problems(withSection('rules', rules))).toEqual(['rule not decided: z@1']);
  });

  it('a carrier is decided by its exception', () => {
    expect(entries('exceptions')[0]).toMatchObject({ ruleId: 'x' });
    expect(problems(withSection('exceptions', []))).toContain('rule not decided: x@1');
  });
});
