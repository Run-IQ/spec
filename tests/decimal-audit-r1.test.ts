/**
 * Job 7, audit round 1 (D1 to D9): inherited fields of a rounding, increment ties, the result
 * limit of every function, the cost of a `number` sum, the division limit, and the argument of
 * `sumNumbers`.
 */
import { describe, expect, it } from 'vitest';
import {
  divideDecimals,
  MAX_DECIMAL_DIGITS,
  roundDecimal,
  SpecError,
  sumNumbers,
  subtractDecimals,
} from '../src/index.js';
import { arithmeticWork } from '../src/proof/arithmetic.js';

function thrown(call: () => unknown): SpecError {
  try {
    call();
  } catch (error) {
    if (error instanceof SpecError) return error;
    throw error;
  }
  throw new Error('expected a SpecError');
}

/** Sets a plain value on `Object.prototype` for the call, as a pollution by data would. */
function polluted<T>(name: string, value: unknown, run: () => T): T {
  const proto = Object.prototype as Record<string, unknown>;
  Object.defineProperty(proto, name, { value, writable: true, configurable: true });
  try {
    return run();
  } finally {
    delete proto[name];
  }
}

describe('D1: a rounding reads own fields only', () => {
  const round = () => roundDecimal('2.5', { scale: 0, mode: 'halfEven' });
  const divide = () => divideDecimals('1', '3', { scale: 2, mode: 'halfUp' });
  const sum = () => sumNumbers([1.234], { scale: 2, mode: 'halfUp' });

  it('an inherited increment changes nothing', () => {
    polluted('increment', '5', () => {
      expect(round()).toBe('2');
      expect(divide()).toBe('0.33');
      expect(sum()).toBe(1.23);
    });
  });

  it('an inherited scale changes nothing for an increment rounding', () => {
    polluted('scale', 5, () => {
      expect(roundDecimal('2.5', { increment: '1', mode: 'halfEven' })).toBe('2');
      expect(divideDecimals('1', '3', { increment: '0.01', mode: 'halfUp' })).toBe('0.33');
      expect(sumNumbers([1.234], { increment: '0.01', mode: 'halfUp' })).toBe(1.23);
    });
  });

  it('an inherited mode is no mode: a rounding without one is still refused', () => {
    polluted('mode', 'up', () => {
      expect(thrown(() => roundDecimal('2.5', { scale: 0 } as never)).code).toBe(
        'INVALID_ROUNDING',
      );
      expect(thrown(() => divideDecimals('1', '3', { scale: 2 } as never)).code).toBe(
        'INVALID_ROUNDING',
      );
    });
  });

  it('an inherited scale is no scale: a rounding without one or an increment is refused', () => {
    polluted('scale', 2, () => {
      expect(thrown(() => roundDecimal('2.5', { mode: 'up' } as never)).code).toBe(
        'INVALID_ROUNDING',
      );
    });
  });
});

describe('D2: increment ties, and a tie with a digit past it', () => {
  // [value, increment, halfUp, halfDown, halfEven, up, down, ceiling, floor]
  const MODES = ['halfUp', 'halfDown', 'halfEven', 'up', 'down', 'ceiling', 'floor'] as const;
  const TABLE: readonly (readonly [string, string, ...string[]])[] = [
    ['5', '10', '10', '0', '0', '10', '0', '10', '0'],
    ['5.5', '10', '10', '10', '10', '10', '0', '10', '0'],
    ['-5.5', '10', '-10', '-10', '-10', '-10', '0', '0', '-10'],
    ['-5', '10', '-10', '0', '0', '-10', '0', '0', '-10'],
    ['15', '10', '20', '10', '20', '20', '10', '20', '10'],
    ['15.5', '10', '20', '20', '20', '20', '10', '20', '10'],
    ['-15', '10', '-20', '-10', '-20', '-20', '-10', '-10', '-20'],
    ['0.25', '0.5', '0.5', '0', '0', '0.5', '0', '0.5', '0'],
    ['0.2500001', '0.5', '0.5', '0.5', '0.5', '0.5', '0', '0.5', '0'],
    ['-0.25', '0.5', '-0.5', '0', '0', '-0.5', '0', '0', '-0.5'],
    ['-0.2500001', '0.5', '-0.5', '-0.5', '-0.5', '-0.5', '0', '0', '-0.5'],
    ['0.75', '0.5', '1', '0.5', '1', '1', '0.5', '1', '0.5'],
  ];
  for (const [value, increment, ...expected] of TABLE) {
    it(`${value} to a multiple of ${increment}`, () => {
      const got = MODES.map((mode) => roundDecimal(value, { increment, mode }));
      expect(got).toEqual(expected);
    });
  }
});

describe('D3: every function bounds its result', () => {
  const nines = '9'.repeat(MAX_DECIMAL_DIGITS);

  it('subtractDecimals', () => {
    expect(thrown(() => subtractDecimals(nines, '-1')).code).toBe('LIMIT_EXCEEDED');
  });
  it('roundDecimal', () => {
    expect(thrown(() => roundDecimal(nines, { increment: '10', mode: 'up' })).code).toBe(
      'LIMIT_EXCEEDED',
    );
  });
  it('divideDecimals', () => {
    expect(thrown(() => divideDecimals(nines, '1', { increment: '10', mode: 'up' })).code).toBe(
      'LIMIT_EXCEEDED',
    );
  });
});

describe('D6: the work of a number sum is counted, and linear', () => {
  it('a contribution of extreme exponent costs at most 650 digit steps, counted', () => {
    const blocks = 250;
    const big = 1.79e308;
    const tiny = 5e-324;
    const values = Array.from({ length: blocks }, () => [big, tiny, -big, -tiny]).flat();
    const before = arithmeticWork().digits;
    expect(sumNumbers(values, undefined)).toBe(0);
    const spent = arithmeticWork().digits - before;
    // 1.79e308 is 309 digits; 5e-324 is "0" and 324 places: every term is counted once.
    expect(spent).toBe(blocks * 2 * (309 + 325));
    expect(spent).toBeLessThanOrEqual(values.length * 650);
  });
  it('the exact sum of the extremes is right', () => {
    expect(sumNumbers([1.79e308, 5e-324, -1.79e308], undefined)).toBe(5e-324);
    expect(sumNumbers([5e-324, 5e-324], undefined)).toBe(1e-323);
  });
});

describe('D7: the quotient limit, one digit over', () => {
  const scale0 = { scale: 0, mode: 'down' } as const;
  it('a quotient of 100 000 digits passes, 100 001 digits throws', () => {
    const at = '1' + '0'.repeat(MAX_DECIMAL_DIGITS - 2); // 99 999 digits
    expect(divideDecimals(at, '0.1', scale0)).toBe('1' + '0'.repeat(MAX_DECIMAL_DIGITS - 1));
    const over = '1' + '0'.repeat(MAX_DECIMAL_DIGITS - 1); // 100 000 digits
    const error = thrown(() => divideDecimals(over, '0.1', scale0));
    expect(error.code).toBe('LIMIT_EXCEEDED');
    expect(error.message).toContain('MAX_DECIMAL_DIGITS');
  });
  it('1 / 0.0...01 (100 000 places) is refused', () => {
    const tiny = '0.' + '0'.repeat(MAX_DECIMAL_DIGITS - 1) + '1';
    expect(thrown(() => divideDecimals('1', tiny, scale0)).code).toBe('LIMIT_EXCEEDED');
  });
});

describe('D8: sumNumbers coerces nothing', () => {
  it.each([
    ['"1"', '1'],
    ['null', null],
    ['1n', 1n],
    ['undefined', undefined],
    ['{}', {}],
  ])('refuses %s, naming the argument', (_name, value) => {
    const error = thrown(() => sumNumbers([value as never], undefined));
    expect(error.code).toBe('INVALID_NUMBER');
    expect(error.message).toContain('argument 1 of sumNumbers');
  });
  it('names the position of the bad one', () => {
    const error = thrown(() => sumNumbers([1, 2, '3' as never], undefined));
    expect(error.message).toContain('argument 3 of sumNumbers');
  });
});
