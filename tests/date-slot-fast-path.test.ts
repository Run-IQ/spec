import { describe, expect, it } from 'vitest';
import { slotTesterOf, slotTimeOrUndefined, slotTimeThrowing } from '../src/intrinsics.js';
import { dateTimeOf, hasDateSlot, notADateMessage } from '../src/values.js';

// The Date slot is read without a throw where the runtime can say it (`util.types.isDate`), and
// with a quiet throw elsewhere. Both must give one answer for every value, and a faulty or absent
// `isDate` must never be believed.

class Sub extends Date {}
const swapped = (): Date => Object.setPrototypeOf(new Date(5), Object.prototype) as Date;
const nullProto = (): Date => Object.setPrototypeOf(new Date(5), null) as Date;
const revoked = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};
const fakeTag = { [Symbol.toStringTag]: 'Date' };

const TABLE: readonly [string, () => object, number | undefined][] = [
  ['a real Date', () => new Date(7), 7],
  ['an invalid Date', () => new Date(NaN), NaN],
  ['a subclass of Date', () => new Sub(8), 8],
  ['a Date under Object.prototype', swapped, 5],
  ['a Date under null', nullProto, 5],
  [
    'a Date of another realm shape: the prototype of Date.prototype',
    () => Date.prototype,
    undefined,
  ],
  [
    'a Date with its own Symbol.toStringTag',
    () => Object.defineProperty(new Date(6), Symbol.toStringTag, { value: 'Other' }),
    6,
  ],
  ['a plain object', () => ({ a: 1 }), undefined],
  ['a null-prototype object', () => Object.create(null) as object, undefined],
  [
    'an object with the Date prototype and no slot',
    () => Object.create(Date.prototype) as object,
    undefined,
  ],
  ['an object that says Date in Symbol.toStringTag', () => fakeTag, undefined],
  ['an array', () => [1, 2], undefined],
  ['a Proxy of a Date', () => new Proxy(new Date(1), {}), undefined],
  ['a revoked Proxy', revoked, undefined],
  ['a function', () => () => 1, undefined],
];

describe('slotTimeOrUndefined and slotTimeThrowing agree', () => {
  for (const [name, make, expected] of TABLE) {
    it(name, () => {
      const value = make();
      const fast = slotTimeOrUndefined(value);
      const slow = slotTimeThrowing(value);
      expect(Object.is(fast, slow)).toBe(true);
      expect(Object.is(fast, expected)).toBe(true);
      expect(hasDateSlot(value)).toBe(expected !== undefined);
    });
  }
});

describe('verdicts on the table', () => {
  it('a real Date and a subclass: time for the first, a refusal for the second', () => {
    expect(dateTimeOf(new Date(7))).toBe(7);
    expect(dateTimeOf(new Sub(8))).toBeUndefined();
    expect(notADateMessage(new Sub(8))).toBe('a Date with a foreign prototype');
  });
  it('a Date under Object.prototype or null is refused as a plain one', () => {
    expect(notADateMessage(swapped())).toBe('a Date with a plain prototype');
    expect(notADateMessage(nullProto())).toBe('a Date with a plain prototype');
    expect(dateTimeOf(swapped())).toBeUndefined();
  });
  it('no slot, no refusal', () => {
    expect(notADateMessage(fakeTag)).toBeUndefined();
    expect(notADateMessage(Object.create(Date.prototype))).toBeUndefined();
  });
});

describe('Error.stackTraceLimit is left as it was found', () => {
  it('restored after a throwing read', () => {
    const saved = Error.stackTraceLimit;
    try {
      Error.stackTraceLimit = 7;
      expect(slotTimeThrowing({})).toBeUndefined();
      expect(Error.stackTraceLimit).toBe(7);
      expect(slotTimeThrowing(new Date(3))).toBe(3);
      expect(Error.stackTraceLimit).toBe(7);
    } finally {
      Error.stackTraceLimit = saved;
    }
  });
  it('a limit that is not a number is not touched', () => {
    const saved = Error.stackTraceLimit;
    try {
      (Error as { stackTraceLimit: unknown }).stackTraceLimit = undefined;
      expect(slotTimeThrowing({})).toBeUndefined();
      expect(Error.stackTraceLimit).toBeUndefined();
    } finally {
      Error.stackTraceLimit = saved;
    }
  });
  it('a limit that cannot be set leaves the read working', () => {
    const saved = Error.stackTraceLimit;
    try {
      Object.defineProperty(Error, 'stackTraceLimit', {
        value: 9,
        writable: false,
        configurable: true,
      });
      expect(slotTimeThrowing({})).toBeUndefined();
      expect(slotTimeThrowing(new Date(4))).toBe(4);
      expect(Error.stackTraceLimit).toBe(9);
    } finally {
      Object.defineProperty(Error, 'stackTraceLimit', {
        value: saved,
        writable: true,
        configurable: true,
      });
    }
  });
});

describe('slotTesterOf believes only an isDate that passes its self-test', () => {
  const hostWith = (isDate: unknown): unknown => ({
    process: {
      getBuiltinModule: (id: string) => (id === 'node:util' ? { types: { isDate } } : undefined),
    },
  });
  const real = (value: unknown): boolean => {
    try {
      Date.prototype.getTime.call(value);
      return true;
    } catch {
      return false;
    }
  };

  it('the runtime of the tests has one, and it answers as the slot does', () => {
    const test = slotTesterOf(globalThis);
    expect(test).toBeTypeOf('function');
    for (const [, make] of TABLE) {
      const value = make();
      expect(test?.(value)).toBe(real(value));
    }
  });
  it('a correct isDate is accepted', () => {
    expect(slotTesterOf(hostWith(real))).toBeTypeOf('function');
  });
  it.each([
    ['always true', () => true],
    ['always false', () => false],
    ['true for any object', (v: unknown) => typeof v === 'object'],
    ['tag based', (v: unknown) => Object.prototype.toString.call(v) === '[object Date]'],
    ['a Date only under Date.prototype', (v: unknown) => v instanceof Date],
  ])('refused: %s', (_name, isDate) => {
    expect(slotTesterOf(hostWith(isDate))).toBeUndefined();
  });
  it.each([
    ['no process', {}],
    ['no getBuiltinModule', { process: {} }],
    [
      'a getBuiltinModule that throws',
      {
        process: {
          getBuiltinModule: () => {
            throw new Error('x');
          },
        },
      },
    ],
    ['no util.types', { process: { getBuiltinModule: () => ({}) } }],
    ['isDate not a function', hostWith('yes')],
    ['a getBuiltinModule that returns nothing', { process: { getBuiltinModule: () => undefined } }],
  ])('absent: %s', (_name, host) => {
    expect(slotTesterOf(host)).toBeUndefined();
  });
});
