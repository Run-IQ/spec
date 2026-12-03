import { OUTPUT_STATUSES } from '../decision/status.js';
import type { OutputStatus } from '../decision/status.js';
import { citeName } from '../errors.js';
import { parsePointer } from '../path/pointer.js';
import type { Target } from './combination.js';
import { instanceKey } from './output-values.js';
import { inStandingOrder, outranks, ruleKey } from './precedence.js';
import type { Standing, Standings } from './precedence.js';
import type { ProofPending, ProofSection, ProofStep } from './types.js';
import { isLifted, LIFTS } from './lifts.js';
import {
  NativeMap,
  NativeSet,
  arrayEvery,
  arrayFilter,
  arrayFind,
  arrayIndexOf,
  arrayPush,
  arraySome,
  mapGet,
  mapHas,
  mapSet,
  mathMax,
  setHas,
  setOf,
  setSize,
  stringStartsWith,
} from '../intrinsics.js';

// Internal to `@run-iq/spec`: what an output or item owes its trace beyond its value: its
// completeness (D-7, the table of Task 9M2), the order of its pending rules (D-5), the ranks of
// competing instances (D-21), and a status that is the strongest of its causes (D-7).

const rankOf = (status: OutputStatus): number => arrayIndexOf(OUTPUT_STATUSES, status);
const CONFLICT = rankOf('conflict');

/** What feeds one output or item: its steps, its pending rules, its strongest exclusion. */
export interface Feed {
  steps: ProofStep[];
  /** The ids of the pending rules, and their entries. */
  pending: string[];
  waiting: ProofPending[];
  /** Pending short-circuit causes, separated because a lower one is settled by an imposed step. */
  shortCircuits: ProofPending[];
  /** The imposed step on this output, if the proof records one. */
  imposed?: ProofStep;
  /** The rank of the strongest exclusion that would have fed it, -1 when none. */
  candidates: number;
  /** True when a tie settled among exceptions puts it in `conflict` (D-7, `Ties`). */
  tie: boolean;
}

/**
 * True when `subject` is an element of the collection `per` (`/foyers/*\/personnes`): its
 * segments are those of `per`, each `*` an element segment (`@<key>`), then one element
 * segment (D-2). A subject deeper or shallower, an index, a group or a time segment is not.
 */
export function inCollection(per: string, subject: string): boolean {
  const pattern = parsePointer(per);
  const segments = parsePointer(subject);
  if (segments.length !== pattern.length + 1) return false;
  const element = (segment: string | undefined): boolean =>
    segment !== undefined && stringStartsWith(segment, '@');
  return (
    arrayEvery(pattern, (part, i) =>
      part === '*' ? element(segments[i]) : part === segments[i],
    ) && element(segments[pattern.length])
  );
}

/**
 * True when the target is `undetermined` by its trace (D-7, the table of Task 9M2): a pending
 * rule feeds it, except an `any` with a `true` contribution, an `all` with a `false` one, and a
 * `highestPriority` whose winner (the step `selected` names) stands strictly above every pending
 * rule feeding it, by precedence then priority (D-23); or it is an `all` no rule reached,
 * without `empty`.
 */
function undeterminedByTrace(target: Target, feed: Feed, standings: Standings): boolean {
  const { combine, empty } = target.declaration;
  const pending = pendingForCompleteness(feed, standings);
  if (
    arraySome(feed.shortCircuits, (entry) => arraySome(pending, (candidate) => candidate === entry))
  ) {
    return true;
  }
  if (pending.length === 0) {
    return combine === 'all' && feed.steps.length === 0 && empty !== true;
  }
  if (combine === 'highestPriority') return !outranksPending(target, feed, standings);
  const decisive = combine === 'any' ? true : combine === 'all' ? false : undefined;
  return decisive === undefined || !arraySome(feed.steps, (step) => step.contribution === decisive);
}

/** Pending rules that can still affect completeness after a short-circuit imposes a value. */
function pendingForCompleteness(feed: Feed, standings: Standings): ProofPending[] {
  if (feed.shortCircuits.length === 0) return feed.waiting;
  const imposed = feed.imposed;
  if (imposed === undefined) return feed.waiting;
  const imposedStanding = mapGet(standings, ruleKey(imposed));
  return arrayFilter(feed.waiting, (entry) => {
    if (!arraySome(feed.shortCircuits, (shortCircuit) => shortCircuit === entry)) return true;
    const pendingStanding = mapGet(standings, ruleKey(entry));
    return (
      imposedStanding === undefined ||
      pendingStanding === undefined ||
      !outranks(imposedStanding, pendingStanding)
    );
  });
}

/** True when the winner of `target` stands strictly above every pending rule feeding it. */
function outranksPending(target: Target, feed: Feed, standings: Standings): boolean {
  const { selected } = target;
  if (selected === undefined) return false;
  const winner = arrayFind(
    feed.steps,
    (step) =>
      step.ruleId === selected.ruleId &&
      step.version === selected.version &&
      step.subject === selected.subject,
  );
  const top = winner === undefined ? undefined : mapGet(standings, ruleKey(winner));
  if (top === undefined) return false;
  return arrayEvery(feed.waiting, (entry) => {
    const standing = mapGet(standings, ruleKey(entry));
    return standing !== undefined && outranks(top, standing);
  });
}

/**
 * The completeness of an output or item: `undetermined output without a cause` (undetermined,
 * though no pending rule nor emptiness makes it so; not reported while `pending` has a redacted
 * entry, `hidden`, which may be its cause), `settled output with pending rules` (not reported
 * while `applied` or `rules` has one: a hidden decisive step, or the winner of a
 * `highestPriority` and the standings of its rules, may settle it).
 */
export function completenessProblems(
  target: Target,
  feed: Feed,
  standings: Standings,
  hidden: ReadonlySet<ProofSection> = new NativeSet(),
): string[] {
  const byTrace = undeterminedByTrace(target, feed, standings);
  if (target.status === 'undetermined') {
    if (byTrace) return [];
    // A pending entry of its output, grouped or not.
    const message = `undetermined output without a cause: ${target.cite()}`;
    const output = { output: target.place.output };
    return isLifted(hidden, LIFTS.undeterminedCause, { message, output }) ? [] : [message];
  }
  // An `all` no rule reached is reported by `combinationProblems`.
  const pending = pendingForCompleteness(feed, standings).length > 0;
  if (!byTrace || !pending) return [];
  const message = `settled output with pending rules: ${target.cite()}`;
  const output = target.place;
  // A standing settles a `highestPriority` only (`outranksPending`), a step an `any`, an `all`
  // (decisive) or a `highestPriority` (its winner): nothing hidden settles another.
  const { combine } = target.declaration;
  const as =
    feed.shortCircuits.length > 0
      ? { as: { rules: 'none' as const } }
      : combine === 'highestPriority'
        ? {}
        : combine === 'any' || combine === 'all'
          ? { as: { rules: 'none' as const } }
          : { as: { rules: 'none' as const, applied: 'none' as const } };
  return isLifted(hidden, LIFTS.settledPending, { message, output, ...as }) ? [] : [message];
}

/** True when the rule ids `pending` are, as a set, the rules listed in `named`. */
export function samePending(named: readonly string[], pending: readonly string[]): boolean {
  const expected = setOf(pending);
  const given = setOf(named);
  return (
    setSize(given) === named.length &&
    setSize(given) === setSize(expected) &&
    arrayEvery(named, (id) => setHas(expected, id))
  );
}

/** True when `pending` (rule ids) is in contribution order, each standing as its entries do. */
export function pendingInOrder(
  pending: readonly string[],
  feed: Feed,
  standings: Standings,
): boolean {
  const first = new NativeMap<string, Standing | undefined>();
  for (let idx145 = 0, list145 = feed.waiting; idx145 < list145.length; idx145++) {
    const entry = list145[idx145] as (typeof list145)[number];
    if (!mapHas(first, entry.ruleId))
      mapSet(first, entry.ruleId, mapGet(standings, ruleKey(entry)));
  }
  return inStandingOrder(pending, (id) => mapGet(first, id));
}

/**
 * The ranks of the steps of a target (D-21): each step with a subject feeding a
 * `highestPriority` output without `per` carries one (`rank missing: id@version at subject`),
 * below the number of instances of its rule there (`rank out of range`; not reported while
 * `applied` has a redacted entry, `hidden`: the other instances may be hidden); no other step
 * carries one (`rank on a step that does not compete`).
 */
export function rankProblems(
  target: Target,
  hidden: ReadonlySet<ProofSection> = new NativeSet(),
): string[] {
  const competing = target.whole && target.declaration.combine === 'highestPriority';
  const issues: string[] = [];
  const instances = new NativeMap<string, number>();
  if (competing) {
    for (let idx146 = 0, list146 = target.steps; idx146 < list146.length; idx146++) {
      const step = list146[idx146] as (typeof list146)[number];
      if (step.subject !== undefined) {
        mapSet(instances, ruleKey(step), (mapGet(instances, ruleKey(step)) ?? 0) + 1);
      }
    }
  }
  for (let idx147 = 0, list147 = target.steps; idx147 < list147.length; idx147++) {
    const step = list147[idx147] as (typeof list147)[number];
    const cited = (): string => citeName(instanceKey(step));
    if (!competing || step.subject === undefined) {
      if (step.rank !== undefined)
        arrayPush(issues, `rank on a step that does not compete: ${cited()}`);
    } else if (step.rank === undefined) {
      arrayPush(issues, `rank missing: ${cited()}`);
    } else if (step.rank >= (mapGet(instances, ruleKey(step)) ?? 0)) {
      // Another instance of the rule, hidden.
      const message = `rank out of range: ${cited()}`;
      const rule = { id: step.ruleId, version: step.version };
      if (!isLifted(hidden, LIFTS.rankRange, { message, rule })) arrayPush(issues, message);
    }
  }
  return issues;
}

/**
 * The status of a target against its causes (D-7): no weaker than its steps, its candidate
 * exclusions and a tie settled among exceptions (`output status weaker than its
 * contributions`, `… than its candidates`, `… than its tie`); once settled, never stronger
 * than the strongest of them (`output status stronger than its causes`): a `conflict` comes
 * from the decisions a tie settled or from a tie among exceptions the proof shows (two short
 * circuits at the top, a discarded carrier), `provisional` from the decisions an assertion
 * made so. The causes seen are a part of them while `rules`, `applied`, `skipped` or
 * `exceptions` has a redacted entry (`hidden`): a status stronger than those seen is then not
 * reported, one weaker still is.
 */
export function causeProblems(
  target: Target,
  feed: Feed,
  hidden: ReadonlySet<ProofSection> = new NativeSet(),
  ties: ReadonlySet<ProofSection> = new NativeSet(),
): string[] {
  const issues: string[] = [];
  const rank = rankOf(target.status);
  let steps = -1;
  for (let idx1045 = 0, list1045 = feed.steps; idx1045 < list1045.length; idx1045++) {
    const step = list1045[idx1045] as (typeof list1045)[number];
    steps = mathMax(steps, rankOf(step.status));
  }
  if (steps > rank)
    arrayPush(issues, `output status weaker than its contributions: ${target.cite()}`);
  if (feed.candidates > rank) {
    arrayPush(issues, `output status weaker than its candidates: ${target.cite()}`);
  }
  const tie = feed.tie ? CONFLICT : -1;
  if (tie > rank) {
    // The tie may be the visible part's alone: a hidden entry may undo it (`ties`).
    const message = `output status weaker than its tie: ${target.cite()}`;
    if (!isLifted(hidden, LIFTS.tieStatus, { message, ties })) arrayPush(issues, message);
  }
  const settled = target.status !== 'undetermined';
  const stronger = settled && rank > mathMax(0, steps, feed.candidates, tie);
  const message = `output status stronger than its causes: ${target.cite()}`;
  if (stronger && !isLifted(hidden, LIFTS.causes, { message, output: target.place, ties })) {
    arrayPush(issues, message);
  }
  return issues;
}
