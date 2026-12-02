import { describe, expect, it } from 'vitest';
import { dateTimeOf, hasDateSlot, isPlainObject, notADateMessage } from '../../src/values.js';

// The hot path of every layer that reads a value: "is this object a plain object, a Date, or a
// Date that is not one?" is asked about every object of a rule set, several times (core's scale
// test asks it about 1.5 million distinct objects per 100 000 rules). Asking must cost a call, not
// a thrown exception: measured on the same run, a throw per object made core's scale test 2.6
// times slower. The budgets are about four times what the fast path takes, and under half of what
// the throwing path takes, on the machine of the audit (read on a clock, so in the heavy project).

const COUNT = 2_000_000;
const BUDGET_MS = 600;

const objects = (): object[] => Array.from({ length: COUNT }, (_, i) => ({ a: i }));

function timed(run: (value: object) => unknown, values: readonly object[]): number {
  const start = performance.now();
  for (const value of values) run(value);
  return performance.now() - start;
}

describe('asking about a plain object costs a call, not a throw', () => {
  const values = objects();

  it('isPlainObject: 2 000 000 plain objects', () => {
    for (const value of values.slice(0, 3)) expect(isPlainObject(value)).toBe(true);
    expect(timed(isPlainObject, values)).toBeLessThan(BUDGET_MS);
  });

  it('notADateMessage: 2 000 000 plain objects', () => {
    for (const value of values.slice(0, 3)) expect(notADateMessage(value)).toBeUndefined();
    expect(timed(notADateMessage, values)).toBeLessThan(BUDGET_MS);
  });

  it('hasDateSlot: 2 000 000 plain objects', () => {
    for (const value of values.slice(0, 3)) expect(hasDateSlot(value)).toBe(false);
    expect(timed(hasDateSlot, values)).toBeLessThan(BUDGET_MS);
  });

  it('dateTimeOf: 2 000 000 plain objects', () => {
    for (const value of values.slice(0, 3)) expect(dateTimeOf(value)).toBeUndefined();
    expect(timed(dateTimeOf, values)).toBeLessThan(BUDGET_MS);
  });
});
