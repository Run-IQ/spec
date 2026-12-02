import { describe, expect, it } from 'vitest';
import { SpecError, sumNumbers } from '../src/index.js';
import { outputProof, problems } from './proof-builders.js';

function thrown(call: () => unknown): SpecError {
  try {
    call();
  } catch (error) {
    if (error instanceof SpecError) return error;
    throw error;
  }
  throw new Error('expected a SpecError');
}

function polluted<T>(name: string, value: unknown, run: () => T): T {
  const proto = Object.prototype as Record<string, unknown>;
  Object.defineProperty(proto, name, { value, writable: true, configurable: true });
  try {
    return run();
  } finally {
    delete proto[name];
  }
}

function nextRepresentable(value: number): number {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, value);
  const encoded = bits.getBigUint64(0);
  bits.setBigUint64(0, value >= 0 ? encoded + 1n : encoded - 1n);
  return bits.getFloat64(0);
}

describe('public sumNumbers', () => {
  it('uses the verifier algorithm for exact sums and rejects the next number', () => {
    const cases = [
      { values: [1e20, 0.1, -1e20] },
      { values: [1e20, 5, -1e20] },
      { values: [1.79e308, 5e-324, -1.79e308] },
      { values: [0.005, 0], rounding: { scale: 2, mode: 'halfEven' as const } },
    ];
    for (const { values, rounding } of cases) {
      const expected = sumNumbers(values, rounding);
      expect(
        problems({
          ...outputProof(
            { type: 'number', combine: 'sum', value: expected, ...(rounding ? { rounding } : {}) },
            values,
          ),
        }),
      ).toEqual([]);
      expect(
        problems({
          ...outputProof(
            {
              type: 'number',
              combine: 'sum',
              value: nextRepresentable(expected),
              ...(rounding ? { rounding } : {}),
            },
            values,
          ),
        }),
      ).toContain('output value does not follow from its contributions: value');
    }
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', '12'],
    ['an object with length', { length: 1, 0: 1 }],
  ])('rejects %s as the values list', (_name, values) => {
    const error = thrown(() => sumNumbers(values as never));
    expect(error.code).toBe('INVALID_NUMBER');
    expect(error.message).toContain('argument 1 of sumNumbers');
  });

  it('rejects a hole, even when Array.prototype is polluted', () => {
    // eslint-disable-next-line no-sparse-arrays -- the hole is the case under test
    const values = [, 1];
    expect(thrown(() => sumNumbers(values as never)).code).toBe('INVALID_NUMBER');
    polluted('0', 5, () => {
      // eslint-disable-next-line no-sparse-arrays -- the hole is the case under test
      expect(thrown(() => sumNumbers([, 1] as never)).code).toBe('INVALID_NUMBER');
    });
  });

  it('uses the values read by the first list traversal', () => {
    const target = [1];
    const values = new Proxy(target, {
      getOwnPropertyDescriptor(object, property) {
        const descriptor = Reflect.getOwnPropertyDescriptor(object, property);
        if (property === '0' && descriptor !== undefined) {
          Object.defineProperty(object, property, { ...descriptor, value: 2 });
        }
        return descriptor;
      },
    });

    expect(sumNumbers(values)).toBe(1);
  });

  it('rejects an accessor item without running it', () => {
    let ran = false;
    const values: number[] = [];
    Object.defineProperty(values, 0, {
      configurable: true,
      enumerable: true,
      get: () => {
        ran = true;
        throw new Error('getter ran');
      },
    });
    expect(thrown(() => sumNumbers(values)).code).toBe('INVALID_NUMBER');
    expect(ran).toBe(false);
  });

  it.each([
    ['a string item', '1'],
    ['a null item', null],
    ['a bigint item', 1n],
    ['NaN', NaN],
    ['Infinity', Infinity],
  ])('rejects %s and names its item position', (_name, item) => {
    const error = thrown(() => sumNumbers([item] as never));
    expect(error.code).toBe('INVALID_NUMBER');
    expect(error.message).toContain('argument 1 of sumNumbers');
  });

  it.each([
    ['null', null],
    ['an empty object', {}],
    ['an unknown mode', { scale: 2, mode: 'sideways' }],
    ['scale and increment together', { scale: 2, increment: '0.01', mode: 'halfUp' }],
    ['an unknown field', { scale: 2, mode: 'halfUp', extra: true }],
  ])('rejects %s as rounding', (_name, rounding) => {
    const error = thrown(() => sumNumbers([1], rounding as never));
    expect(error.code).toBe('INVALID_ROUNDING');
    expect(error.message).toContain('argument 2 of sumNumbers');
  });

  it('does not read an inherited rounding mode', () => {
    polluted('mode', 'halfUp', () => {
      const error = thrown(() => sumNumbers([1], { scale: 2 } as never));
      expect(error.code).toBe('INVALID_ROUNDING');
      expect(error.message).toContain('argument 2 of sumNumbers');
    });
  });

  it('returns finite nearest numbers, normalizing every zero to positive zero', () => {
    expect(sumNumbers([])).toBe(0);
    expect(Object.is(sumNumbers([-0]), 0)).toBe(true);
    expect(Object.is(sumNumbers([0.1, -0.1]), 0)).toBe(true);
    expect(() => sumNumbers([1.7e308, 1.7e308])).toThrow(
      expect.objectContaining({ code: 'INVALID_NUMBER' }),
    );
  });
});
