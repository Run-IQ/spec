import { citeName, newSpecError, quoteText, unreadableMessage } from '../errors.js';
import { canonicalSha256Hex } from '../canonical.js';
import { IssueList } from '../issues.js';
import type { RuleValidationIssue } from '../issues.js';
import { dimensionValueProblem } from '../rule/dimensions.js';
import { isCivilDate } from '../time/civil.js';
import type { CivilDate } from '../time/civil.js';
import {
  hasLoneSurrogate,
  holeMessage,
  isPlainObject,
  loneSurrogateMessage,
  ordinary,
  ownCopy,
  undefinedMessage,
  own,
} from '../values.js';
import { readLimits, STEPS_PER_NODE } from './limits.js';
import type { Limits, ReferentialLimits } from './limits.js';
import { ALWAYS, sweepNesting } from './nesting.js';
import type { Edge, Work } from './nesting.js';
import { REFERENTIAL_FORMAT } from './types.js';
import type { Period, Referential, ReferentialMember } from './types.js';
import {
  NativeMap,
  NativeSet,
  NativeString,
  arrayConcat,
  arrayIncludes,
  arrayIsArray,
  arrayMap,
  arrayPush,
  arraySort,
  bare,
  defineValue,
  elementOf,
  hasOwnKey,
  mapEntriesArray,
  mapGet,
  mapSet,
  mapValuesArray,
  mathMax,
  numberIsSafeInteger,
  objectHasOwn,
  objectKeys,
  setAdd,
  setHas,
  setOf,
  setValuesArray,
  stringIncludes,
} from '../intrinsics.js';

export type { ReferentialLimits } from './limits.js';

const KEYS: readonly string[] = [
  'format',
  'id',
  'version',
  'dimension',
  'codeSystem',
  'codes',
  'groups',
  'sourceRef',
];
const GROUP_KEYS: readonly string[] = ['exhaustive', 'members', 'sourceRef'];
const MEMBER_KEYS: readonly string[] = ['value', 'from', 'until', 'sourceRef'];
const PERIOD_KEYS: readonly string[] = ['from', 'until', 'sourceRef'];

/** One period, `[from, until)`; `from` is `ALWAYS` when the period has no start. */
interface Span {
  from: CivilDate;
  until: CivilDate | null;
}

type Add = (path: string, message: string) => void;

/**
 * Checks a referential document (`Referential`) without throwing and returns every problem
 * found, each with the path of its field (`groups.UE.members[0].until`; `''` for the whole
 * value). It agrees with `schema/referential.schema.json` on JSON documents, and also checks
 * what JSON Schema cannot express:
 * - size: more than `maxNodes` nodes (default 100 000; the periods of `codes`, the groups and
 *   their members) stops the check with `referential too large: <n> nodes`, counted from the
 *   keys of `codes` and `groups` before any group is read, then from the lengths of the lists
 *   before any member is read;
 * - a period must not be empty (`until` after `from`); the periods of one code, and those of
 *   one value listed twice in a group, must not overlap;
 * - a value is never both a code and a group; with `codes`, every member is a group or a code;
 * - no cycle of groups at any date: the dates where memberships start and end are swept in
 *   order; each group-in-group membership that starts is checked by a search that alternates
 *   forward from the member and backward from the group, so it costs at most twice the smaller
 *   side (`cycle A > B > A from 2020-01-01`; `from the beginning` for memberships without
 *   `from`);
 * - nesting at most `maxDepth` groups deep (default 64, at most 1 024) at any date, measured in
 *   the same sweep from heights kept per group and recomputed only where a membership changed
 *   (`group nesting deeper than 64`);
 * - work: the sweep counts its steps (each edge read, each height marked or recomputed) and
 *   stops past `maxSteps` (default 100 per node counted, so that validity never depends on the
 *   configured `maxNodes`) with `referential too complex: more than <n> steps`, so that no
 *   document costs minutes of work;
 * - no text with a lone UTF-16 surrogate.
 *
 * Each property is read once. A property that cannot be read (a getter or a Proxy trap that
 * throws) gives `<path> could not be read: <reason>`; the value itself unreadable gives
 * `referential could not be read: <reason>`. Throws `SpecError` (`INVALID_REFERENTIAL`) only
 * for invalid options: not an object, unreadable, a limit that is not a positive integer, or
 * `maxDepth` above 1 024.
 *
 * Lists at most 100 problems, in the order found, then one last issue `further problems not
 * listed (limit 100)`; a path or message longer than 1024 code units is cut there, then `…`
 * (`IssueList`, shared by every validator of the package).
 */
export function validateReferential(
  value: unknown,
  options: ReferentialLimits = {},
): RuleValidationIssue[] {
  return check(value, readLimits(options)).issues;
}

/**
 * The normal form of a referential, so that one meaning has one form and one digest:
 * - the members of each group sorted by `value`, then `from` (absent first), `until` (absent
 *   last) and `sourceRef` (absent first), in UTF-16 code units; the periods of each code sorted
 *   the same way by `from`, `until` and `sourceRef`;
 * - `until: null` written as an absent `until` (no end), on members and code periods;
 * - an entry listed twice, identical once normalized, kept once;
 * - two periods of one value (or one code) that meet (`until` of one is `from` of the next)
 *   and have the same `sourceRef` merged into one; with different sources the boundary stays,
 *   since the source is content.
 *
 * Reads each property of `referential` once and returns a copy that shares nothing with it.
 * Throws `SpecError` (`INVALID_REFERENTIAL`) with the first issue of `validateReferential` when
 * the referential is not valid (with the same `options`).
 */
export function normalizeReferential(
  referential: unknown,
  options: ReferentialLimits = {},
): Referential {
  const { issues, normal } = check(referential, readLimits(options));
  const tuple36 = issues;
  const first = elementOf(tuple36, 0);
  if (first !== undefined || normal === undefined) {
    throw newSpecError('INVALID_REFERENTIAL', first?.message ?? 'invalid referential');
  }
  return ordinary(normal);
}

/**
 * `sha256Hex(canonicalize(normalizeReferential(referential, options)))`: the digest a decision
 * cites for the referential it used (`ruleSets`, `kind: 'referential'`). The same meaning
 * gives the same digest, whatever the order of keys, members and periods, and whether an open
 * end is written `until: null` or left out. Throws `SpecError` (`INVALID_REFERENTIAL`) for an
 * invalid referential.
 */
export function computeReferentialDigest(
  referential: Referential,
  options: ReferentialLimits = {},
): string {
  const normal = normalizeReferential(referential, options);
  // The normal form is this package's copy: its values were counted when they were read.
  return ownCopy(() => canonicalSha256Hex(normal));
}

/**
 * Internal (not exported from the package): the steps the cycle and depth sweep took on
 * `value`, so that tests bound the work without a clock.
 */
export function referentialCheckSteps(value: unknown, options: ReferentialLimits = {}): number {
  return check(value, readLimits(options)).steps;
}

function check(
  value: unknown,
  limits: Limits,
): { issues: RuleValidationIssue[]; normal: Referential | undefined; steps: number } {
  // The budget is set once the nodes are counted (`readReferential`).
  const work: Work = { steps: 0, limit: 0 };
  const issues = new IssueList();
  const add: Add = (path, message) => {
    issues.add(path, message);
  };
  let normal: Referential | undefined;
  try {
    normal = readReferential(value, limits, add, work);
  } catch (error) {
    return {
      issues: [{ path: '', message: unreadableMessage('referential', error) }],
      normal: undefined,
      steps: work.steps,
    };
  }
  return {
    issues: issues.toArray(),
    normal: issues.length === 0 ? normal : undefined,
    steps: work.steps,
  };
}

/** A group as read once: its raw members, read after the size check. */
interface RawGroup {
  name: string;
  exhaustive: boolean;
  sourceRef: string | undefined;
  members: readonly unknown[] | undefined;
  length: number;
}

/**
 * Checks the referential and builds its normal form as it reads it; the form is complete only
 * when no issue was added.
 */
function readReferential(
  value: unknown,
  limits: Limits,
  add: Add,
  work: Work,
): Referential | undefined {
  if (!isPlainObject(value)) {
    add('', 'a referential must be a plain object');
    return undefined;
  }
  const fields = readFields(value, '', KEYS, 'referential has an unknown key', add);
  if (fields === undefined) return undefined;

  if (fields.format !== REFERENTIAL_FORMAT) {
    add('format', `format must be ${quoteText(REFERENTIAL_FORMAT)}`);
  }
  for (
    let idx37 = 0, list37 = ['id', 'version', 'dimension'] as const;
    idx37 < list37.length;
    idx37++
  ) {
    const key = list37[idx37] as (typeof list37)[number];
    checkText(fields[key], key, add);
  }
  checkSourceRef(fields, '', add);
  if (fields.codeSystem !== undefined) {
    if (
      checkText(fields.codeSystem, 'codeSystem', add) &&
      stringIncludes(NativeString(fields.codeSystem), ':')
    ) {
      add('codeSystem', 'codeSystem must not hold ":"');
    }
  }

  // Size first: from the keys (each code has a period, each group is a node) before any code
  // or group is read, then from the lengths of the lists before any member is read.
  const codeKeys = fields.codes === undefined ? [] : ownKeys(fields.codes, 'codes', add);
  const groupKeys = ownKeys(fields.groups, 'groups', add);
  if (codeKeys === undefined || groupKeys === undefined) return undefined;
  if (codeKeys.length + groupKeys.length > limits.maxNodes) {
    add('', `referential too large: ${codeKeys.length + groupKeys.length} nodes`);
    return undefined;
  }
  const codes = fields.codes === undefined ? undefined : readCodeLists(fields.codes, codeKeys, add);
  const groups = readGroups(fields.groups, groupKeys, add);
  let nodes = 0;
  for (
    let idx7001 = 0, list7001 = codes === undefined ? [] : mapValuesArray(codes);
    idx7001 < list7001.length;
    idx7001++
  ) {
    const periods = list7001[idx7001] as (typeof list7001)[number];
    nodes += periods?.length ?? 0;
  }
  for (let idx1005 = 0, list1005 = groups ?? []; idx1005 < list1005.length; idx1005++) {
    const group = list1005[idx1005] as (typeof list1005)[number];
    nodes += 1 + group.length;
  }
  if (nodes > limits.maxNodes) {
    add('', `referential too large: ${nodes} nodes`);
    return undefined;
  }
  work.limit = limits.maxSteps ?? STEPS_PER_NODE * mathMax(nodes, 1);

  const codeNames = new NativeSet<string>();
  const normalCodes: Record<string, Period[]> = bare({});
  if (codes !== undefined) {
    for (let idx38 = 0, list38 = mapEntriesArray(codes); idx38 < list38.length; idx38++) {
      const tuple1006 = list38[idx38] as (typeof list38)[number];
      const code = tuple1006[0];
      const periods = tuple1006[1];
      setAdd(codeNames, code);
      if (periods !== undefined) {
        defineField(normalCodes, code, checkPeriods(periods, `codes.${code}`, add));
      }
    }
  }
  if (groups === undefined) return undefined;
  const groupNames = setOf(arrayMap(groups, (g) => g.name));
  for (let idx39 = 0, list39 = setValuesArray(groupNames); idx39 < list39.length; idx39++) {
    const name = list39[idx39] as (typeof list39)[number];
    if (setHas(codeNames, name))
      add(`groups.${name}`, `${citeName(name)} is both a code and a group`);
  }

  const edges: Edge[] = [];
  let membersValid = true;
  const normalGroups: Referential['groups'] = bare({});
  for (let idx40 = 0, list40 = groups; idx40 < list40.length; idx40++) {
    const group = list40[idx40] as (typeof list40)[number];
    const members =
      group.members === undefined
        ? undefined
        : checkMembers(group, codes === undefined ? undefined : codeNames, groupNames, edges, add);
    if (members === undefined) {
      membersValid = false;
      continue;
    }
    const normalGroup: Referential['groups'][string] = { exhaustive: group.exhaustive, members };
    if (group.sourceRef !== undefined) defineValue(normalGroup, 'sourceRef', group.sourceRef, true);
    defineField(normalGroups, group.name, normalGroup);
  }
  if (membersValid) {
    const found = sweepNesting(edges, limits.maxDepth, work);
    if (found.cycle !== undefined) add('groups', found.cycle);
    if (found.tooDeep) add('groups', `group nesting deeper than ${limits.maxDepth}`);
    if (found.tooComplex) {
      add('groups', `referential too complex: more than ${work.limit} steps`);
    }
  }

  const normal: Referential = {
    format: REFERENTIAL_FORMAT,
    id: NativeString(fields.id),
    version: NativeString(fields.version),
    dimension: NativeString(fields.dimension),
    groups: normalGroups,
  };
  if (typeof fields.codeSystem === 'string')
    defineValue(normal, 'codeSystem', fields.codeSystem, true);
  if (codes !== undefined) defineValue(normal, 'codes', normalCodes, true);
  if (typeof fields.sourceRef === 'string')
    defineValue(normal, 'sourceRef', fields.sourceRef, true);
  return normal;
}

/** Plain assignment would turn a `__proto__` key into a prototype change. */
function defineField<T>(target: Record<string, T>, key: string, value: T): void {
  defineValue(target, key, value, true);
}

/** Code-unit order, `undefined` first. */
function compareText(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return a < b ? -1 : 1;
}

/** The order of normal entries: `from` (absent first), `until` (absent last), `sourceRef`. */
function compareSpans(
  a: { from?: string; until?: string | null; sourceRef?: string },
  b: { from?: string; until?: string | null; sourceRef?: string },
): number {
  return (
    compareText(own(a, 'from'), own(b, 'from')) ||
    compareText(own(a, 'until') ?? '~', own(b, 'until') ?? '~') ||
    compareText(own(a, 'sourceRef'), own(b, 'sourceRef'))
  );
}

/**
 * `entries` sorted by `compare`, an entry equal to its neighbour dropped: two entries are equal
 * when their canonical texts are, compared by their sha256 (`canonicalSha256Hex`), so no
 * canonical text is ever built whole.
 */
function sortedUnique<T>(entries: readonly T[], compare: (a: T, b: T) => number): T[] {
  const out: T[] = [];
  let last: string | undefined;
  for (
    let idx1007 = 0, list1007 = arraySort(arrayConcat(entries), compare);
    idx1007 < list1007.length;
    idx1007++
  ) {
    const entry = list1007[idx1007] as (typeof list1007)[number];
    // An entry of the normal form: this package's copy.
    const key = ownCopy(() => canonicalSha256Hex(entry));
    if (key !== last) arrayPush(out, entry);
    last = key;
  }
  return out;
}

/**
 * Reads the own keys of `value` once each, into a plain record. A key whose value is
 * `undefined` is absent, known or not; any other unknown key is reported.
 * A property that cannot be read is reported and gives `undefined`: the caller checks nothing
 * more of that record, so a getter that throws gives one issue, not a cascade.
 */
function readFields(
  value: Record<string, unknown>,
  prefix: string,
  known: readonly string[],
  unknownMessage: string,
  add: Add,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = bare({});
  let readable = true;
  for (let idx42 = 0, list42 = objectKeys(value); idx42 < list42.length; idx42++) {
    const key = list42[idx42] as (typeof list42)[number];
    const path = `${prefix}${key}`;
    let member: unknown;
    try {
      member = value[key];
    } catch (error) {
      add(path, unreadableMessage(path, error));
      readable = false;
      continue;
    }
    if (member === undefined) continue;
    // Known keys only: `__proto__` is never one, so plain assignment stays data.
    if (arrayIncludes(known, key)) out[key] = member;
    else add(path, `${unknownMessage} ${quoteText(key)}`);
  }
  return readable ? out : undefined;
}

/**
 * Checks the optional `sourceRef` of a record read by `readFields` (the legal source of the
 * referential, a group, a membership or a code period): absent, or a non-empty string.
 */
function checkSourceRef(fields: Record<string, unknown>, prefix: string, add: Add): void {
  if (objectHasOwn(fields, 'sourceRef') && fields.sourceRef !== undefined) {
    checkText(fields.sourceRef, `${prefix}sourceRef`, add);
  }
}

/** True for a non-empty string without lone surrogate; reports any other value at `path`. */
function checkText(value: unknown, path: string, add: Add): boolean {
  if (typeof value !== 'string' || value === '') {
    add(path, `${citeName(path)} must be a non-empty string`);
    return false;
  }
  if (hasLoneSurrogate(value)) {
    add(path, loneSurrogateMessage(path));
    return false;
  }
  return true;
}

/**
 * The problem with `name` as a code or a group name, or `undefined`: a non-empty value
 * without `:`, which separates a code system from a code.
 */
function nameProblem(name: string, kind: 'code' | 'group name'): string | undefined {
  if (name === '') return `${kind} must not be empty`;
  if (hasLoneSurrogate(name)) return `${kind} ${quoteText(name)} contains a lone UTF-16 surrogate`;
  if (stringIncludes(name, ':')) return `${kind} ${quoteText(name)} must not hold ":"`;
  return undefined;
}

/**
 * The own keys of `codes` or `groups`, read once: `[]` when the value is not an object (its
 * reader reports it), `undefined` after reporting keys that cannot be read.
 */
function ownKeys(value: unknown, path: string, add: Add): string[] | undefined {
  try {
    return isPlainObject(value) ? objectKeys(value) : [];
  } catch (error) {
    add(path, unreadableMessage(path, error));
    return undefined;
  }
}

/** The codes and their period lists (`undefined` for an unreadable or refused list). */
function readCodeLists(
  value: unknown,
  keys: readonly string[],
  add: Add,
): Map<string, PeriodList | undefined> {
  const codes = new NativeMap<string, PeriodList | undefined>();
  if (!isPlainObject(value)) {
    add('codes', 'codes must be an object of period lists');
    return codes;
  }
  for (let idx43 = 0, list43 = keys; idx43 < list43.length; idx43++) {
    const code = list43[idx43] as (typeof list43)[number];
    const path = `codes.${code}`;
    let periods: unknown;
    try {
      periods = value[code];
    } catch (error) {
      add(path, unreadableMessage(path, error));
      mapSet(codes, code, undefined);
      continue;
    }
    // An entry of the map whose value is `undefined` is absent.
    if (periods === undefined) continue;
    const problem = nameProblem(code, 'code');
    if (problem !== undefined) {
      add('codes', problem);
      continue;
    }
    // The length is read once: the size check and the read of the periods both use it.
    const length: unknown = arrayIsArray(periods) ? periods.length : undefined;
    if (!arrayIsArray(periods) || !isCount(length)) {
      add(path, `${citeName(path)} must be an array of periods`);
      mapSet(codes, code, undefined);
    } else if (length === 0) {
      add(path, `${citeName(path)} must list at least one period`);
      mapSet(codes, code, undefined);
    } else {
      mapSet(codes, code, { list: periods, length });
    }
  }
  return codes;
}

/** A list of periods with its `length`, read once. */
interface PeriodList {
  readonly list: readonly unknown[];
  readonly length: number;
}

/** True for a list length: a safe integer, 0 or more (only a Proxy claims anything else). */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && numberIsSafeInteger(value) && value >= 0;
}

/** The groups, each read once with the length of its member list; `undefined` if refused. */
function readGroups(value: unknown, keys: readonly string[], add: Add): RawGroup[] | undefined {
  if (!isPlainObject(value)) {
    add('groups', 'groups must be an object of groups');
    return undefined;
  }
  const groups: RawGroup[] = [];
  for (let idx44 = 0, list44 = keys; idx44 < list44.length; idx44++) {
    const name = list44[idx44] as (typeof list44)[number];
    const path = `groups.${name}`;
    let group: unknown;
    try {
      group = value[name];
    } catch (error) {
      add(path, unreadableMessage(path, error));
      continue;
    }
    // An entry of the map whose value is `undefined` is absent.
    if (group === undefined) continue;
    const problem = nameProblem(name, 'group name');
    if (problem !== undefined) {
      add('groups', problem);
      continue;
    }
    try {
      arrayPush(groups, readGroup(group, name, path, add));
    } catch (error) {
      add(path, unreadableMessage(path, error));
    }
  }
  return groups;
}

function readGroup(value: unknown, name: string, path: string, add: Add): RawGroup {
  const refused = { name, exhaustive: false, sourceRef: undefined, members: undefined, length: 0 };
  if (!isPlainObject(value)) {
    add(path, `${citeName(path)} must be an object { exhaustive, members }`);
    return refused;
  }
  const fields = readFields(
    value,
    `${path}.`,
    GROUP_KEYS,
    `${citeName(path)} has an unknown key`,
    add,
  );
  if (fields === undefined) return refused;
  checkSourceRef(fields, `${path}.`, add);
  const exhaustive = fields.exhaustive;
  if (typeof exhaustive !== 'boolean') {
    add(`${path}.exhaustive`, `${citeName(path)}.exhaustive must be a boolean`);
  }
  const members = fields.members;
  if (!arrayIsArray(members)) {
    add(`${path}.members`, `${citeName(path)}.members must be an array of members`);
    return refused;
  }
  const list: readonly unknown[] = members;
  let length: unknown;
  try {
    length = list.length;
  } catch (error) {
    add(`${path}.members`, unreadableMessage(`${path}.members`, error));
    return refused;
  }
  if (!isCount(length)) {
    add(`${path}.members`, `${citeName(path)}.members must be an array of members`);
    return refused;
  }
  return {
    name,
    exhaustive: exhaustive === true,
    sourceRef: typeof fields.sourceRef === 'string' ? fields.sourceRef : undefined,
    members: list,
    length,
  };
}

/**
 * Checks the periods of one code and returns them in normal form: sorted, `until: null`
 * dropped, identical ones kept once. Identical periods are one period, not an overlap.
 */
function checkPeriods(periods: PeriodList, path: string, add: Add): Period[] {
  const read: Period[] = [];
  const { list, length } = periods;
  for (let i = 0; i < length; i++) {
    const at = `${path}[${i}]`;
    try {
      if (!hasOwnKey(list, i)) {
        add(path, holeMessage(path, i));
        continue;
      }
      const item = list[i];
      if (item === undefined) {
        add(at, undefinedMessage(at));
        continue;
      }
      const period = readPeriod(item, at, add);
      if (period !== undefined) arrayPush(read, period);
    } catch (error) {
      add(at, unreadableMessage(at, error));
    }
  }
  const normal = sortedUnique(read, compareSpans);
  const overlap = firstOverlap(
    arrayMap(normal, (p) => ({ from: p.from, until: own(p, 'until') ?? null })),
  );
  if (overlap !== undefined) add(path, `${citeName(path)} has overlapping periods from ${overlap}`);
  return mergeAdjacent(normal);
}

function readPeriod(value: unknown, path: string, add: Add): Period | undefined {
  if (!isPlainObject(value)) {
    add(path, `${citeName(path)} must be a period { from, until }`);
    return undefined;
  }
  const fields = readFields(
    value,
    `${path}.`,
    PERIOD_KEYS,
    `${citeName(path)} has an unknown key`,
    add,
  );
  if (fields === undefined) return undefined;
  checkSourceRef(fields, `${path}.`, add);
  const from = fields.from;
  const until = fields.until;
  let valid = true;
  if (!isCivilDate(from)) {
    add(`${path}.from`, `${citeName(path)}.from must be a civil date YYYY-MM-DD`);
    valid = false;
  }
  if (until != null && !isCivilDate(until)) {
    add(`${path}.until`, `${citeName(path)}.until must be a civil date YYYY-MM-DD or null`);
    valid = false;
  }
  if (!valid || !isCivilDate(from)) return undefined;
  const end = isCivilDate(until) ? until : null;
  if (checkSpan(from, end, path, add) === undefined) return undefined;
  const period: Period = { from };
  if (end !== null) defineValue(period, 'until', end, true);
  if (typeof fields.sourceRef === 'string')
    defineValue(period, 'sourceRef', fields.sourceRef, true);
  return period;
}

/** The span, or `undefined` after reporting an empty one. */
function checkSpan(
  from: CivilDate,
  until: CivilDate | null,
  path: string,
  add: Add,
): Span | undefined {
  if (until !== null && until <= from) {
    add(`${path}.until`, `${citeName(path)}.until must be after from ${from}: the period is empty`);
    return undefined;
  }
  return { from, until };
}

/** The start of the first overlap between two spans, or `undefined`. */
function firstOverlap(spans: readonly Span[]): CivilDate | undefined {
  const sorted = arraySort(arrayConcat(spans), (a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : 0,
  );
  let end: CivilDate | null | undefined;
  let found: CivilDate | undefined;
  for (let idx45 = 0, list45 = sorted; idx45 < list45.length; idx45++) {
    const span = list45[idx45] as (typeof list45)[number];
    if (end !== undefined && (end === null || span.from < end)) {
      if (found === undefined || span.from < found) found = span.from;
    }
    if (end === undefined || (end !== null && (span.until === null || span.until > end))) {
      end = span.until;
    }
  }
  return found;
}

/**
 * Checks the members of one group, records its group-in-group memberships in `edges` and
 * returns the members in normal form (sorted, `until: null` dropped, identical ones kept once:
 * an identical repetition is one membership, not an overlap). Returns `undefined` when a member
 * could not be read or was refused, so that nesting is not measured on a partial graph.
 */
function checkMembers(
  group: RawGroup,
  codes: ReadonlySet<string> | undefined,
  groupNames: ReadonlySet<string>,
  edges: Edge[],
  add: Add,
): ReferentialMember[] | undefined {
  const path = `groups.${group.name}.members`;
  const read: ReferentialMember[] = [];
  let valid = true;
  const members = group.members ?? [];
  for (let i = 0; i < group.length; i++) {
    const at = `${path}[${i}]`;
    let member: ReferentialMember | undefined;
    try {
      if (!hasOwnKey(members, i)) add(path, holeMessage(path, i));
      else {
        const item = members[i];
        if (item === undefined) add(at, undefinedMessage(at));
        else member = readMember(item, at, codes, groupNames, add);
      }
    } catch (error) {
      add(at, unreadableMessage(at, error));
    }
    if (member === undefined) valid = false;
    else arrayPush(read, member);
  }
  const normal = sortedUnique(read, (a, b) => compareText(a.value, b.value) || compareSpans(a, b));
  const byValue = new NativeMap<string, Span[]>();
  for (let idx46 = 0, list46 = normal; idx46 < list46.length; idx46++) {
    const member = list46[idx46] as (typeof list46)[number];
    const span = { from: own(member, 'from') ?? ALWAYS, until: own(member, 'until') ?? null };
    const spans = mapGet(byValue, member.value) ?? [];
    arrayPush(spans, span);
    mapSet(byValue, member.value, spans);
    if (setHas(groupNames, member.value)) {
      arrayPush(edges, { group: group.name, member: member.value, ...span });
    }
  }
  for (let idx47 = 0, list47 = mapEntriesArray(byValue); idx47 < list47.length; idx47++) {
    const tuple1008 = list47[idx47] as (typeof list47)[number];
    const value = tuple1008[0];
    const spans = tuple1008[1];
    const overlap = spans.length > 1 ? firstOverlap(spans) : undefined;
    if (overlap !== undefined) {
      const when = overlap === ALWAYS ? 'from the beginning' : `from ${overlap}`;
      add(path, `${citeName(path)} lists ${citeName(value)} twice ${when}`);
    }
  }
  return valid ? mergeAdjacent(normal) : undefined;
}

/**
 * Sorted entries with two neighbours of one value that meet (`until` of the first is `from`
 * of the second) and have the same `sourceRef` merged into one: one meaning, one form.
 */
function mergeAdjacent<T extends { value?: string; from?: string; until?: string | null }>(
  sorted: readonly (T & { sourceRef?: string })[],
): T[] {
  const out: (T & { sourceRef?: string })[] = [];
  for (let idx48 = 0, list48 = sorted; idx48 < list48.length; idx48++) {
    const entry = list48[idx48] as (typeof list48)[number];
    const last = elementOf(out, out.length - 1);
    if (
      last !== undefined &&
      own(last, 'value') === own(entry, 'value') &&
      own(last, 'sourceRef') === own(entry, 'sourceRef') &&
      own(last, 'until') != null &&
      own(last, 'until') === own(entry, 'from')
    ) {
      const merged = { ...last };
      if (own(entry, 'until') == null) delete merged.until;
      else defineValue(merged, 'until', own(entry, 'until'), true);
      out[out.length - 1] = merged;
    } else {
      arrayPush(out, entry);
    }
  }
  return out;
}

function readMember(
  value: unknown,
  path: string,
  codes: ReadonlySet<string> | undefined,
  groupNames: ReadonlySet<string>,
  add: Add,
): ReferentialMember | undefined {
  if (!isPlainObject(value)) {
    add(path, `${citeName(path)} must be a member { value, from?, until? }`);
    return undefined;
  }
  const fields = readFields(
    value,
    `${path}.`,
    MEMBER_KEYS,
    `${citeName(path)} has an unknown key`,
    add,
  );
  if (fields === undefined) return undefined;
  checkSourceRef(fields, `${path}.`, add);
  let valid = true;
  const member = fields.value;
  const valuePath = `${path}.value`;
  const problem = dimensionValueProblem(member, valuePath);
  if (problem !== undefined) {
    add(valuePath, problem);
    valid = false;
  } else if (typeof member === 'string' && stringIncludes(member, ':')) {
    add(valuePath, `${citeName(valuePath)} must not hold ":"`);
    valid = false;
  } else if (
    typeof member === 'string' &&
    codes !== undefined &&
    !setHas(codes, member) &&
    !setHas(groupNames, member)
  ) {
    add(
      valuePath,
      `${citeName(valuePath)} ${citeName(member)} is neither a group nor a code of codes`,
    );
    valid = false;
  }
  const from = fields.from;
  const until = fields.until;
  if (from !== undefined && !isCivilDate(from)) {
    add(`${path}.from`, `${citeName(path)}.from must be a civil date YYYY-MM-DD`);
    valid = false;
  }
  if (until !== undefined && until !== null && !isCivilDate(until)) {
    add(`${path}.until`, `${citeName(path)}.until must be a civil date YYYY-MM-DD or null`);
    valid = false;
  }
  if (!valid || typeof member !== 'string') return undefined;
  const start = isCivilDate(from) ? from : undefined;
  const end = isCivilDate(until) ? until : undefined;
  if (checkSpan(start ?? ALWAYS, end ?? null, path, add) === undefined) return undefined;
  const normal: ReferentialMember = { value: member };
  if (start !== undefined) defineValue(normal, 'from', start, true);
  if (end !== undefined) defineValue(normal, 'until', end, true);
  if (typeof fields.sourceRef === 'string')
    defineValue(normal, 'sourceRef', fields.sourceRef, true);
  return normal;
}
