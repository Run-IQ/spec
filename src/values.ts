import { citeName } from './errors.js';
import {
  NativeMap,
  NativeString,
  NativeUint8Array,
  arrayIsArray,
  arrayPop,
  arrayPush,
  bare,
  datePrototype,
  defineValue,
  functionCall,
  getPrototypeOf,
  mapGet,
  mapSet,
  numberIsSafeInteger,
  objectGetOwnPropertyDescriptor,
  objectHasOwn,
  objectKeys,
  objectPrototype,
  regExpTest,
  slotTimeOrUndefined,
  symbolToStringTag,
  uint8ArrayLength,
  uint8ArrayPrototype,
  uint8ArraySet,
} from './intrinsics.js';

/**
 * The deepest a free-form JSON value carried by the format may nest: rule `params`,
 * `condition.value` and extension values, proof output values, contributions and unrounded
 * values, and the values of a decision input (below `data`, `meta.context`, or the value of a
 * temporal period: `data.a` is 1 level deep). A value holds at most this many nested levels of
 * non-empty arrays or objects (`{ "a": 1 }` is 1 level). A deeper value is refused, so every
 * consumer of the format (another runtime, a plain `JSON.parse`, a recursive reader) can read
 * any valid document on an ordinary stack. JSON Schema cannot express it: the validators check
 * it. `core`'s `maxInputDepth` stays at or below it.
 */
export const MAX_JSON_DEPTH = 1000;

/**
 * The most values one call of this package reads from its caller: each element of a list, each
 * member of an object, counted BEFORE any is read (a list's claimed `length` first). Past it the
 * value is refused (`<path> is too large: more than 10000000 values`), so the work is bounded by
 * a count, never by a clock, even for a sparse array of length 2^32 - 1 or a Proxy that claims
 * 10^12 elements. Every walk of a caller value shares it: the copy of a free-form value, the
 * canonical form, the readers of rules, proofs, referentials, pointers and inputs.
 *
 * A value is counted once: as its JSON text holds it (an object shared by two paths counts on
 * each), when it is read from the caller. A copy this package made (a proof's snapshot, a
 * normalized rule, an input's copy) is walked again without spending (`ownCopy`), so every
 * function reading the same value accepts and refuses at the same count.
 */
export const MAX_JSON_VALUES = 10_000_000;

/**
 * The most UTF-16 code units the leaf pointers of one decision input hold in all (D-15), 2^28.
 * Each leaf of the input tree hashes its full pointer twice (its salt and its content), so the
 * work of a digest follows the total length of the pointers, which can grow far faster than
 * the input: a long key above many values is repeated in each of their pointers, and a value
 * shared by many paths has leaves on each. Past it, `validateProofInput` reports the input
 * (`the leaf pointers of the input hold more than 268435456 code units`) and every digest of it
 * refuses it, before anything is hashed. The total is counted, never built. An input of
 * `MAX_JSON_VALUES` leaves fits when its pointers average 26 code units.
 */
export const MAX_INPUT_LEAF_TEXT = 2 ** 28;

/**
 * The most values the options of one call may hold (`verifyProof`'s `rules` with their `params`,
 * its `trustedKeys`; `verifyAttestation`'s `trustedKeys`). The proof has a budget of its own.
 * An object, so that a test can lower it.
 */
export const optionsLimits = { nodes: 10_000_000 };
/** The default of `optionsLimits.nodes`: past it, the call throws `VerifyOptionsError`. */
export const MAX_VERIFY_OPTIONS_NODES = 10_000_000;

/** The values the current call may still read; `undefined` outside `withValueBudget`. */
let budget: { remaining: number } | undefined;
/** Whether a `spendValues` of the current budget was refused: the budget ran out. */
let exhausted = false;
/** How many `ownCopy` calls are running: while one is, nothing is spent. */
let ownCopies = 0;
/** The values the last outermost `withValueBudget` call spent (`lastValuesSpent`). */
let lastSpent = 0;

/**
 * Internal: runs `read` with one budget of `MAX_JSON_VALUES` values, shared by every walk it
 * makes (a nested call, as `verifyProof` normalizing a rule, shares the budget of the outer one).
 * Calls are synchronous, so the budget is the current call's alone.
 */
export function withValueBudget<T>(read: () => T, limit: number = MAX_JSON_VALUES): T {
  // Nested, it shares the budget; inside `ownCopy` nothing is spent, so no budget is needed.
  if (budget !== undefined || ownCopies > 0) return read();
  const current = { remaining: limit };
  budget = current;
  exhausted = false;
  try {
    return read();
  } finally {
    budget = undefined;
    lastSpent = limit - current.remaining;
  }
}

/**
 * Internal: runs `read` over a copy this package made (a snapshot, a normalized rule): its
 * values were counted when they were read from the caller, so walking them again spends
 * nothing. `read` must never reach a caller's value.
 */
export function ownCopy<T>(read: () => T): T {
  ownCopies += 1;
  try {
    return read();
  } finally {
    ownCopies -= 1;
  }
}

/**
 * Internal, for tests: the values the last outermost `withValueBudget` call spent, so that a
 * test proves each value of the caller is counted exactly once.
 */
export function lastValuesSpent(): number {
  return lastSpent;
}

/**
 * Internal: spends `count` values of the current budget, before they are read; false (nothing
 * spent) when fewer remain, or when `count` is not a count. Outside `withValueBudget`, one read
 * of at most `MAX_JSON_VALUES` values is allowed. Inside `ownCopy`, nothing is spent.
 */
export function spendValues(count: number): boolean {
  if (!numberIsSafeInteger(count) || count < 0) return false;
  if (ownCopies > 0) return true;
  const left = budget === undefined ? MAX_JSON_VALUES : budget.remaining;
  if (count > left) {
    exhausted = true;
    return false;
  }
  if (budget !== undefined) budget.remaining = left - count;
  return true;
}

/** Internal: whether the current (or last) budget ran out: a read was refused for its size. */
export function budgetExhausted(): boolean {
  return exhausted;
}

/** Internal: the problem of a value whose reading would pass `MAX_JSON_VALUES`. */
export function tooLargeMessage(path: string): string {
  return `${citeName(path)} is too large: more than ${MAX_JSON_VALUES} values`;
}

/** What `ownElement` answers for an element the array does not have (a hole). */
export const HOLE: object = bare({});
/** What `ownElement` answers for an element that is an accessor (a getter or a setter). */
export const ACCESSOR: object = bare({});

/**
 * Element `index` of `list`, read once as its own data property: `HOLE` when the array has no such
 * element of its own (never what `Array.prototype` holds at that index), `ACCESSOR` when it is a
 * getter or a setter (JSON holds values, and a getter could answer otherwise the next time).
 */
export function ownElement(list: readonly unknown[], index: number): unknown {
  const descriptor = objectGetOwnPropertyDescriptor(list, index);
  if (descriptor === undefined) return HOLE;
  if (objectHasOwn(descriptor, 'get') || objectHasOwn(descriptor, 'set')) return ACCESSOR;
  return descriptor.value;
}

/** Internal: the problem of an array with an accessor at `index` (JSON holds plain values). */
export function accessorMessage(path: string, index: number): string {
  return `${citeName(path)} has an accessor at index ${index}: arrays must hold plain values`;
}

/** Internal: the problem of an array with no element at `index` (a hole is not JSON). */
export function holeMessage(path: string, index: number): string {
  return `${citeName(path)} has a hole at index ${index}: arrays must be dense`;
}

/**
 * Internal: the problem of an `undefined` where JSON needs a value: an array item, or a member
 * of a free-form value (a member of an object the format defines is absent instead).
 */
export function undefinedMessage(path: string): string {
  return `${citeName(path)} is not JSON: undefined`;
}

/** Internal: why `readList` stopped, and the path to report it at. */
export interface ListProblem {
  readonly path: string;
  readonly message: string;
}

/**
 * Internal: the elements of the caller's array `list`, read once each, or the problem that
 * stops the read: a `length` that is not a count (only a Proxy claims one), a list too large for
 * the budget (checked before any element is read) or a hole, reported at `path`; an `undefined`
 * element, reported at its own path (`<path>[i] is not JSON: undefined`). A getter or a Proxy
 * trap that throws is passed on: each caller reads under its own guard.
 */
export function readList(list: readonly unknown[], path: string): unknown[] | ListProblem {
  const length: unknown = list.length;
  if (typeof length !== 'number' || !numberIsSafeInteger(length) || length < 0) {
    return { path, message: `${citeName(path)} has an invalid length` };
  }
  if (!spendValues(length)) return { path, message: tooLargeMessage(path) };
  const items: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const item = ownElement(list, i);
    if (item === HOLE) return { path, message: holeMessage(path, i) };
    if (item === ACCESSOR) return { path, message: accessorMessage(path, i) };
    if (item === undefined) {
      return { path: `${path}[${i}]`, message: undefinedMessage(`${path}[${i}]`) };
    }
    arrayPush(items, item);
  }
  return items;
}

/**
 * Value classification shared by `canonicalize` and the rule normalizer. Both checks work
 * across realms (vm contexts, iframes, worker globals), where `instanceof` fails.
 */

/**
 * The time value of a `Date` (`NaN` for an invalid Date), or `undefined` when `value` is not
 * one. A value is a `Date` only if both hold: it has the internal date slot
 * (`Date.prototype.getTime` reads it and nothing else, so a fake with `Symbol.toStringTag =
 * 'Date'` has none), and its prototype IS the `Date.prototype` of this realm, compared in one
 * step with no walk up the chain (a hostile chain costs one read). Anything else that carries
 * the slot (a subclass, a Date of another realm, a Date under `Object.prototype`) is not a
 * `Date` here and is refused with its pointer (`notADateMessage`): the caller converts it to a
 * string first. A class named `Date` has no slot, so it is no Date at all.
 */
export function dateTimeOf(value: unknown): number | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  // Throws for a revoked Proxy, which `readReferenceDate` reports as unreadable.
  // The slot under another prototype is not a Date here (see `hasDateSlot`), so the slot is read
  // only for the one prototype that can make a Date: no throw for every plain object.
  if (getPrototypeOf(value) !== datePrototype) return undefined;
  return dateSlotOf(value);
}

/** The time value held by the internal date slot of `value`, or `undefined` when it has none. */
function dateSlotOf(value: unknown): number | undefined {
  // No `Object.prototype.toString` here: it reads `Symbol.toStringTag`, which a Proxy or an
  // accessor would see. `getTime` reads the internal slot and nothing else, and throws without it.
  if (typeof value !== 'object' || value === null) return undefined;
  return slotTimeOrUndefined(value);
}

/**
 * The refusal of a value that holds the internal slot of a Date without being a `Date`:
 * `a Date with a plain prototype` (`Object.prototype`, `null`) or `a Date with a foreign
 * prototype` (any other that is not `Date.prototype`: a subclass, a Date of another realm).
 * `undefined` for a real Date and for a value with
 * no slot. One text everywhere a value is read: canonical form, rules, inputs, windows.
 */
export function notADateMessage(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !hasDateSlot(value)) return undefined;
  if (getPrototypeOf(value) === datePrototype) return undefined;
  return hasPlainPrototype(value)
    ? 'a Date with a plain prototype'
    : 'a Date with a foreign prototype';
}

/**
 * Whether `value` holds the internal slot of a Date, whatever its prototype. An object is a
 * `Date` only if it has that slot AND `Date.prototype` of this realm as its prototype (a
 * subclass or a Date of another realm is not one); one with the slot under any other prototype
 * (`Object.setPrototypeOf(new Date(0), Object.prototype)`, `Map.prototype`, ...) is neither a
 * `Date` nor a plain object: it is refused, with its pointer, wherever a value is read
 * (`notADateMessage`). One with no slot is plain, whatever its `Symbol.toStringTag` says.
 */
export function hasDateSlot(value: unknown): boolean {
  return dateSlotOf(value) !== undefined;
}

/**
 * A plain object: its prototype is `null` or some realm's `Object.prototype`. An object that
 * inherits from anything else, a null-prototype object included, is refused, because its
 * inherited properties would be invisible to the canonical form.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || arrayIsArray(value)) return false;
  return hasPlainPrototype(value) && !hasDateSlot(value);
}

/** True when the prototype of `value` is `null` or some realm's `Object.prototype`. */
function hasPlainPrototype(value: object): boolean {
  const proto: unknown = getPrototypeOf(value);
  return proto === null || proto === objectPrototype || isForeignObjectPrototype(proto);
}

/** True for `Object.prototype` of another realm. */
function isForeignObjectPrototype(proto: unknown): boolean {
  if (proto === null || typeof proto !== 'object') return false;
  if (getPrototypeOf(proto) !== null || objectKeys(proto).length > 0) return false;
  const ctor: unknown = objectGetOwnPropertyDescriptor(proto, 'constructor')?.value;
  return (
    typeof ctor === 'function' &&
    ctor.name === 'Object' &&
    (ctor as { prototype?: unknown }).prototype === proto
  );
}

/**
 * A lone UTF-16 surrogate: a high one not followed by a low one, or a low one not preceded by a
 * high one.
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * True when `text` holds a lone UTF-16 surrogate, which no UTF-8 text can carry: I-JSON
 * (RFC 7493) and JCS (RFC 8785) refuse it.
 */
export function hasLoneSurrogate(text: string): boolean {
  return regExpTest(LONE_SURROGATE, text);
}

/**
 * Internal: the message refusing `subject` (a raw field path, or a description; cited by
 * `citeName`) for a lone surrogate.
 */
export function loneSurrogateMessage(subject: string): string {
  return `${citeName(subject)} contains a lone UTF-16 surrogate`;
}

/**
 * The type of `value` as a message writes it: `null`, `array`, or its `typeof`. Never throws: a
 * value that cannot be inspected (a revoked Proxy, on which `Array.isArray` throws) gives
 * `unreadable value`.
 */
export function typeName(value: unknown): string {
  if (value === null) return 'null';
  try {
    if (arrayIsArray(value)) return 'array';
  } catch {
    return 'unreadable value';
  }
  return typeof value;
}

/** `%TypedArray%.prototype`: its getters read a typed array's internal slots, never caller code. */
const TYPED_ARRAY_PROTOTYPE: object = getPrototypeOf(uint8ArrayPrototype) as object;
const TYPED_ARRAY_TAG = objectGetOwnPropertyDescriptor(
  TYPED_ARRAY_PROTOTYPE,
  symbolToStringTag,
)?.get;
const TYPED_ARRAY_LENGTH = objectGetOwnPropertyDescriptor(TYPED_ARRAY_PROTOTYPE, 'length')?.get;

/**
 * Internal: copies the bytes of `value` into `target` and returns true when `value` is a real
 * `Uint8Array` of any realm (a Node `Buffer` included) of exactly `target.length` bytes; else
 * leaves `target` as it is and returns false. Runs no caller code, as `bytesOf`.
 */
export function copyBytesInto(value: unknown, target: Uint8Array): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (TYPED_ARRAY_TAG === undefined || TYPED_ARRAY_LENGTH === undefined) return false;
  try {
    if (functionCall(TYPED_ARRAY_TAG, value) !== 'Uint8Array') return false;
    if (functionCall(TYPED_ARRAY_LENGTH, value) !== uint8ArrayLength(target)) return false;
    // The tag above proves `value` holds the internal slots of a Uint8Array.
    uint8ArraySet(target, value as Uint8Array);
    return true;
  } catch {
    return false;
  }
}

/**
 * Internal: a copy of the bytes of `value` when it is a real `Uint8Array` of any realm (a Node
 * `Buffer` included), else `undefined`. Runs no caller code: the type and the length come from
 * the internal slots (a Proxy, which has none, is refused), and the bytes are copied by
 * `Uint8Array.prototype.set` from those slots. The copy is the caller's bytes at that moment:
 * later changes to `value` do not reach it.
 */
export function bytesOf(value: unknown): Uint8Array | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (TYPED_ARRAY_TAG === undefined || TYPED_ARRAY_LENGTH === undefined) return undefined;
  try {
    const tag: unknown = functionCall(TYPED_ARRAY_TAG, value);
    if (tag !== 'Uint8Array') return undefined;
    const length: unknown = functionCall(TYPED_ARRAY_LENGTH, value);
    if (typeof length !== 'number') return undefined;
    const copy = new NativeUint8Array(length);
    // The tag above proves `value` holds the internal slots of a Uint8Array.
    uint8ArraySet(copy, value as Uint8Array);
    return copy;
  } catch {
    return undefined;
  }
}

/**
 * The own value of `record[key]`, or `undefined` when `record` has no such own property: a field
 * of a caller's object (or of a parsed one) is never read through its prototype chain, so an
 * absent optional field stays absent whatever `Object.prototype` holds.
 */
export function own<T extends object, K extends keyof T>(record: T, key: K): T[K] {
  return objectHasOwn(record, key) ? record[key] : (undefined as T[K]);
}

/**
 * A deep copy of `value` (plain JSON data) whose objects and arrays have the ordinary
 * prototypes, for what spec hands back to a caller: inside, spec reads objects without a
 * prototype, but a caller expects `result.hasOwnProperty(...)` and the like to work. Values that
 * are not plain objects or arrays (a `Uint8Array`, a function) are kept as they are. Iterative,
 * so depth costs no stack.
 */
export function ordinary<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  const fresh = (source: object): object => (arrayIsArray(source) ? [] : {});
  const copies = new NativeMap<object, object>();
  const root = fresh(value);
  const pending: [object, object][] = [[value, root]];
  mapSet(copies, value, root);
  while (pending.length > 0) {
    const next = arrayPop(pending) as [object, object];
    const source = next[0];
    const target = next[1];
    const keys = arrayIsArray(source) ? indexKeys(source) : objectKeys(source);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i] as string;
      const child = (source as Record<string, unknown>)[key];
      let out: unknown = child;
      if (
        typeof child === 'object' &&
        child !== null &&
        (arrayIsArray(child) || isPlainObject(child))
      ) {
        let copy = mapGet(copies, child);
        if (copy === undefined) {
          copy = fresh(child);
          mapSet(copies, child, copy);
          arrayPush(pending, [child, copy]);
        }
        out = copy;
      }
      defineValue(target, key, out, true);
    }
  }
  return root as T;
}

function indexKeys(list: readonly unknown[]): string[] {
  const keys: string[] = [];
  for (let i = 0; i < list.length; i++) defineValue(keys, i, NativeString(i), true);
  return keys;
}
