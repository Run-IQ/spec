import type { JsonValue } from '../canonical.js';
import { OUTPUT_STATUSES } from '../decision/status.js';
import type { OutputStatus } from '../decision/status.js';
import { citeName } from '../errors.js';
import { formatPointer, parsePointer } from '../path/pointer.js';
import { append } from './collect.js';
import { combinationProblems, comparator, SELECTING } from './combination.js';
import type { Context, Target } from './combination.js';
import {
  causeProblems,
  completenessProblems,
  inCollection,
  pendingInOrder,
  rankProblems,
  samePending,
} from './completeness.js';
import type { Feed } from './completeness.js';
import { declarationOf, imposedKey, instanceKey } from './output-values.js';
import type {
  ProofBounds,
  ProofItem,
  ProofOutput,
  ProofPending,
  ProofSelection,
  ProofSkip,
  ProofStep,
  ProofView,
} from './types.js';
import { isLifted, LIFTS } from './lifts.js';
import type { OutputIdentity } from './lifts.js';
import {
  NativeMap,
  NativeSet,
  arrayEvery,
  arrayFilter,
  arrayForEach,
  arrayIndexOf,
  arrayPop,
  arrayPush,
  arraySlice,
  arraySome,
  mapEntriesArray,
  mapGet,
  mapHas,
  mapSet,
  mapValuesArray,
  mathMax,
  setAdd,
  setHas,
  setOf,
  setSize,
  setValuesArray,
} from '../intrinsics.js';

/** The types whose values are ordered, so that bounds can hold them. */
const ORDERED: ReadonlySet<string> = setOf(['number', 'decimal', 'enum', 'date', 'dateTime']);

const rankOf = (status: OutputStatus): number => arrayIndexOf(OUTPUT_STATUSES, status);

/** How messages cite an item: `name at subject`. */
export function citeItem(output: string, subject: string): string {
  return `${citeName(output)} at ${citeName(subject)}`;
}

const newFeed = (): Feed => ({
  steps: [],
  pending: [],
  waiting: [],
  shortCircuits: [],
  candidates: -1,
  tie: false,
});

/** A node of the trie of the subjects of a per output: an item ends at it, or an exclusion. */
interface Node {
  children: Map<string, Node>;
  item?: Feed;
  skip: number;
  /** An exclusion of a rule a tie among exceptions reaches ends here. */
  tie: boolean;
}

const newNode = (): Node => ({ children: new NativeMap(), skip: -1, tie: false });

/**
 * The feeds of the items of one per output, by subject. A step or a pending rule goes to the
 * deepest item containing its subject; an exclusion counts for every item its subject contains
 * and for the deepest one containing it; one without subject, for every item. Linear in the
 * segments of the subjects: each is walked once in a trie.
 */
class ItemTrie {
  private readonly root = newNode();
  private everywhere = -1;
  private tiedEverywhere = false;

  /** Adds an item; false when one with this subject is already there (a duplicate). */
  add(subject: string, feed: Feed): boolean {
    const node = this.walk(subject, true);
    if (node === undefined || node.item !== undefined) return false;
    node.item = feed;
    return true;
  }

  /** The feed of the deepest item containing `subject`, if any. */
  deepest(subject: string): Feed | undefined {
    let found: Feed | undefined;
    this.walk(subject, false, (node) => {
      if (node.item !== undefined) found = node.item;
    });
    return found;
  }

  /** An exclusion at `subject` (every item without), of status `rank`, `tie` when tied. */
  exclude(subject: string | undefined, rank: number, tie: boolean): void {
    if (subject === undefined) {
      this.everywhere = mathMax(this.everywhere, rank);
      this.tiedEverywhere ||= tie;
      return;
    }
    const containing = this.deepest(subject);
    if (containing !== undefined) {
      containing.candidates = mathMax(containing.candidates, rank);
      containing.tie ||= tie;
    }
    const node = this.walk(subject, true);
    if (node !== undefined) {
      node.skip = mathMax(node.skip, rank);
      node.tie ||= tie;
    }
  }

  /** Passes down the strongest exclusion of each node, and its ties, to the items below it. */
  settle(): void {
    const stack: [Node, number, boolean][] = [[this.root, this.everywhere, this.tiedEverywhere]];
    for (let next = arrayPop(stack); next !== undefined; next = arrayPop(stack)) {
      const tuple148 = next;
      const node = tuple148[0];
      const above = tuple148[1];
      const tiedAbove = tuple148[2];
      const rank = mathMax(above, node.skip);
      const tie = tiedAbove || node.tie;
      if (node.item !== undefined) {
        node.item.candidates = mathMax(node.item.candidates, rank);
        node.item.tie ||= tie;
      }
      for (
        let idx1046 = 0, list1046 = mapValuesArray(node.children);
        idx1046 < list1046.length;
        idx1046++
      ) {
        const child = list1046[idx1046] as (typeof list1046)[number];
        arrayPush(stack, [child, rank, tie]);
      }
    }
  }

  private walk(subject: string, create: boolean, visit?: (node: Node) => void): Node | undefined {
    let node = this.root;
    for (let idx149 = 0, list149 = parsePointer(subject); idx149 < list149.length; idx149++) {
      const segment = list149[idx149] as (typeof list149)[number];
      let child = mapGet(node.children, segment);
      if (child === undefined) {
        if (!create) return undefined;
        child = newNode();
        mapSet(node.children, segment, child);
      }
      node = child;
      visit?.(node);
    }
    return node;
  }
}

/** The per outputs, non-per outputs and items of `p`, each fed from the trace. */
interface Feeds {
  outputs: Map<string, Feed>;
  items: Map<ProofItem, Feed>;
  /** `step feeds no item`, `pending rule feeds no item`, in trace order. */
  /**
   * The steps, pending rules and exclusions of a per output that feed no item, with the item
   * that would feed them (its output and element) when one could.
   */
  strays: Stray[];
}

function feedsOf(p: ProofView, listed: ReadonlyMap<string, ProofOutput>, context: Context): Feeds {
  const { ties } = context;
  const outputs = new NativeMap<string, Feed>();
  const items = new NativeMap<ProofItem, Feed>();
  const tries = new NativeMap<string, ItemTrie>();
  for (let idx150 = 0, list150 = mapEntriesArray(listed); idx150 < list150.length; idx150++) {
    const tuple1047 = list150[idx150] as (typeof list150)[number];
    const name = tuple1047[0];
    const output = tuple1047[1];
    if (output.per === undefined) mapSet(outputs, name, newFeed());
    else mapSet(tries, name, new ItemTrie());
  }
  for (let idx151 = 0, list151 = p.items; idx151 < list151.length; idx151++) {
    const item = list151[idx151] as (typeof list151)[number];
    const trie = mapGet(tries, item.output);
    if (trie === undefined) continue;
    const feed = newFeed();
    // A repeated item is reported by `orderProblems`; only the first is fed.
    if (trie.add(item.subject, feed)) mapSet(items, item, feed);
  }
  const strays: Stray[] = [];
  const route = (
    entry: ProofStep | ProofPending,
    output: string,
    what: string,
  ): Feed | undefined => {
    const direct = mapGet(outputs, output);
    if (direct !== undefined) return direct;
    const trie = mapGet(tries, output);
    if (trie === undefined) return undefined;
    const feed = entry.subject === undefined ? undefined : trie.deepest(entry.subject);
    if (feed === undefined) {
      const message = `${what} feeds no item: ${citeName(instanceKey(entry))}`;
      const item = elementOf(mapGet(listed, output)?.per, entry.subject);
      arrayPush(strays, item === undefined ? { message } : { message, output: { output, item } });
    }
    return feed;
  };
  for (let idx152 = 0, list152 = p.applied; idx152 < list152.length; idx152++) {
    const step = list152[idx152] as (typeof list152)[number];
    const feed = route(step, step.output, 'step');
    if (feed === undefined) continue;
    arrayPush(feed.steps, step);
    if (setHas(context.imposed, imposedKey(step, step.output))) feed.imposed = step;
    feed.tie ||= ties.reaches(step);
  }
  for (let idx153 = 0, list153 = p.pending; idx153 < list153.length; idx153++) {
    const entry = list153[idx153] as (typeof list153)[number];
    if (entry.output !== undefined) {
      const feed = route(entry, entry.output, 'pending rule');
      if (feed !== undefined) {
        arrayPush(feed.pending, entry.ruleId);
        arrayPush(feed.waiting, entry);
        feed.tie ||= ties.reaches(entry);
      }
    }
    if (entry.shortCircuits !== undefined) {
      arrayForEach(entry.shortCircuits, (output) => {
        const shortCircuitFeed = route(entry, output, 'pending rule');
        if (shortCircuitFeed === undefined) return;
        if (entry.output !== output) {
          arrayPush(shortCircuitFeed.pending, entry.ruleId);
          arrayPush(shortCircuitFeed.waiting, entry);
        }
        arrayPush(shortCircuitFeed.shortCircuits, entry);
        shortCircuitFeed.tie ||= ties.reaches(entry);
      });
    }
  }
  for (let idx154 = 0, list154 = p.skipped; idx154 < list154.length; idx154++) {
    const skip = list154[idx154] as (typeof list154)[number];
    // A per output is fed by instances (D-21): an exclusion without subject is grouped.
    const perOutput = skip.output !== undefined && mapHas(tries, skip.output);
    if (perOutput && skip.subject === undefined && skip.instances === undefined) {
      // Grouped (instances aside): no item, visible or not, would feed it.
      arrayPush(strays, { message: `exclusion feeds no item: ${citeName(instanceKey(skip))}` });
    }
    exclude(skip, outputs, tries, ties.reaches(skip));
  }
  for (
    let idx155 = 0, list155 = setValuesArray(ties.shortCircuits);
    idx155 < list155.length;
    idx155++
  ) {
    const name = list155[idx155] as (typeof list155)[number];
    const direct = mapGet(outputs, name);
    if (direct !== undefined) direct.tie = true;
    mapGet(tries, name)?.exclude(undefined, -1, true);
  }
  for (let idx1048 = 0, list1048 = mapValuesArray(tries); idx1048 < list1048.length; idx1048++) {
    const trie = list1048[idx1048] as (typeof list1048)[number];
    trie.settle();
  }
  return { outputs, items, strays };
}

function exclude(
  skip: ProofSkip,
  outputs: Map<string, Feed>,
  tries: Map<string, ItemTrie>,
  tie: boolean,
): void {
  if (skip.output === undefined) return;
  const rank = rankOf(skip.status);
  const direct = mapGet(outputs, skip.output);
  if (direct !== undefined) {
    direct.candidates = mathMax(direct.candidates, rank);
    direct.tie ||= tie;
  }
  mapGet(tries, skip.output)?.exclude(skip.subject, rank, tie);
}

/** What an output and an item share: a status, a value, bounds, a selection. */
interface Entry {
  status: OutputStatus;
  value?: JsonValue;
  bounds?: ProofBounds;
  selected?: ProofSelection;
}

/** The problems of the status, value, bounds and selection of an output or an item. */
function entryProblems(entry: Entry, cite: () => string, output: ProofOutput): string[] {
  const issues: string[] = [];
  const undetermined = entry.status === 'undetermined';
  if (undetermined && entry.value !== undefined) {
    arrayPush(issues, `undetermined output has a value: ${cite()}`);
  }
  const { bounds } = entry;
  if (bounds !== undefined) append(issues, boundsProblems(bounds, undetermined, cite, output));
  if (entry.selected !== undefined) {
    if (undetermined) arrayPush(issues, `selected on an undetermined output: ${cite()}`);
    else if (!setHas(SELECTING, output.combine)) {
      arrayPush(issues, `selected on a ${output.combine} output: ${cite()}`);
    }
  }
  return issues;
}

function boundsProblems(
  bounds: ProofBounds,
  undetermined: boolean,
  cite: () => string,
  output: ProofOutput,
): string[] {
  if (!undetermined) return [`bounds on a settled output: ${cite()}`];
  const { min, max } = bounds;
  if (min === undefined && max === undefined) return [`bounds without min or max: ${cite()}`];
  if (!setHas(ORDERED, output.type)) return [`bounds on an unordered output: ${cite()}`];
  const compare = comparator(declarationOf(output));
  if (min !== undefined && max !== undefined && compare(min, max) === 1) {
    return [`bounds min above max: ${cite()}`];
  }
  return [];
}

/**
 * Internal: the problems of the outputs and items of `p` (`listed`: each output name, first
 * entry), in this order: their status, value, bounds and selection, as outputs and items
 * (`undetermined output has a value`, `bounds on a settled output`, …; a per output carries no
 * value, bounds, selection, contributors nor pending rules; an item belongs to a per output);
 * the steps and pending rules of a per output that no item contains; then, by output and its
 * items, whether the value follows from the contributions (`combinationProblems`) and the
 * pending rules are those of the `pending` section; then the statuses: a per output's is the
 * strongest of its items' (determined without item), and no output or item is weaker than a
 * contribution or a candidate exclusion that feeds it.
 *
 * With redacted entries (`context.hidden`), what a hidden entry could make true is not reported:
 * a step or pending rule feeding no item (`items`), pending rules missing from the trace
 * (`pending`), a per output's status above its items' (`items`), and the checks of
 * `combinationProblems`, `completenessProblems`, `rankProblems` and `causeProblems` that need
 * every step, exclusion, exception or rule. A visible output whose steps are all redacted is
 * then accepted; one weaker than a visible contribution is still refused.
 */
export function outputProblems(
  p: ProofView,
  listed: ReadonlyMap<string, ProofOutput>,
  context: Context,
): string[] {
  const issues: string[] = [];
  const nonPer = new NativeSet<string>();
  for (let idx156 = 0, list156 = mapEntriesArray(listed); idx156 < list156.length; idx156++) {
    const tuple1049 = list156[idx156] as (typeof list156)[number];
    const name = tuple1049[0];
    const output = tuple1049[1];
    const cited = (): string => citeName(name);
    if (output.per === undefined) {
      append(issues, entryProblems(output, cited, output));
      continue;
    }
    const { value, bounds, selected, contributors, pending } = output;
    if (value !== undefined || bounds !== undefined || selected !== undefined) {
      arrayPush(issues, `per output carries a value: ${cited()}`);
    }
    if (contributors.length > 0 || pending.length > 0) {
      arrayPush(issues, `per output carries contributors: ${cited()}`);
    }
  }
  for (let idx157 = 0, list157 = p.items; idx157 < list157.length; idx157++) {
    const item = list157[idx157] as (typeof list157)[number];
    const output = mapGet(listed, item.output);
    if (output === undefined) continue;
    if (output.per === undefined) {
      if (!setHas(nonPer, item.output))
        arrayPush(issues, `item of a non-per output: ${citeName(item.output)}`);
      setAdd(nonPer, item.output);
      continue;
    }
    append(
      issues,
      entryProblems(item, () => citeItem(item.output, item.subject), output),
    );
    if (!inCollection(output.per, item.subject)) {
      arrayPush(issues, `item outside its per collection: ${citeItem(item.output, item.subject)}`);
    }
  }
  const { hidden } = context;
  const feeds = feedsOf(p, listed, context);
  // The item a stray step or pending rule feeds may be redacted.
  for (let idx158 = 0, list158 = feeds.strays; idx158 < list158.length; idx158++) {
    const { message, output } = list158[idx158] as (typeof list158)[number];
    if (output === undefined || !isLifted(hidden, LIFTS.itemsOfCollection, { message, output })) {
      arrayPush(issues, message);
    }
  }
  const targets = targetsOf(p, listed, feeds);
  for (let idx159 = 0, list159 = targets; idx159 < list159.length; idx159++) {
    const { target, feed, pending } = list159[idx159] as (typeof list159)[number];
    append(issues, combinationProblems(target, context));
    // A pending rule of the target may be redacted: its own pending rules are then a superset.
    if (!samePending(pending, feed.pending)) {
      const message = `pending differ from pending rules: ${target.cite()}`;
      if (
        !pendingHidden(pending, feed.pending, (id) =>
          isLifted(hidden, LIFTS.outputPending, {
            message,
            rule: { id },
            output: { output: target.place.output },
          }),
        )
      ) {
        arrayPush(issues, message);
      }
    } else if (!pendingInOrder(pending, feed, context.standings)) {
      arrayPush(issues, `pending not in contribution order: ${target.cite()}`);
    }
    append(issues, completenessProblems(target, feed, context.standings, hidden));
    append(issues, rankProblems(target, hidden));
  }
  append(issues, statusProblems(p, listed, feeds, targets, context));
  return issues;
}

/** A stray (`Feeds`): its message, and the item that would feed it, if any could. */
interface Stray {
  message: string;
  output?: OutputIdentity;
}

/**
 * The item of a per collection `per` that would contain `subject`: the element of the
 * collection it is under, or `undefined` when it is under none (no item could feed it).
 */
function elementOf(per: string | undefined, subject: string | undefined): string | undefined {
  if (per === undefined || subject === undefined) return undefined;
  const depth = parsePointer(per).length + 1;
  const segments = parsePointer(subject);
  if (segments.length < depth) return undefined;
  const element = formatPointer(arraySlice(segments, 0, depth));
  return inCollection(per, element) ? element : undefined;
}

/**
 * True when the pending rules a target lists (`named`) are those that feed it (`fed`) and
 * more, each listed once, and `hidden` is true for each rule more (a hidden pending entry of
 * it): the pending entries that would make them equal may be hidden.
 */
function pendingHidden(
  named: readonly string[],
  fed: readonly string[],
  hidden: (id: string) => boolean,
): boolean {
  const listed = setOf(named);
  if (setSize(listed) !== named.length || arraySome(fed, (id) => !setHas(listed, id))) return false;
  const found = setOf(fed);
  return arrayEvery(
    arrayFilter(named, (id) => !setHas(found, id)),
    hidden,
  );
}

interface Fed {
  target: Target;
  feed: Feed;
  pending: readonly string[];
}

/** The outputs without `per` and the items, as targets of combination, with their feeds. */
function targetsOf(p: ProofView, listed: ReadonlyMap<string, ProofOutput>, feeds: Feeds): Fed[] {
  const itemsOf = new NativeMap<string, ProofItem[]>();
  for (let idx160 = 0, list160 = p.items; idx160 < list160.length; idx160++) {
    const item = list160[idx160] as (typeof list160)[number];
    const list = mapGet(itemsOf, item.output);
    if (list === undefined) mapSet(itemsOf, item.output, [item]);
    else arrayPush(list, item);
  }
  const fed: Fed[] = [];
  for (let idx161 = 0, list161 = mapEntriesArray(listed); idx161 < list161.length; idx161++) {
    const tuple1050 = list161[idx161] as (typeof list161)[number];
    const name = tuple1050[0];
    const output = tuple1050[1];
    const declaration = declarationOf(output);
    const direct = mapGet(feeds.outputs, name);
    if (direct !== undefined) {
      arrayPush(fed, {
        target: {
          ...output,
          cite: () => citeName(name),
          declaration,
          steps: direct.steps,
          whole: true,
          place: { output: name },
        },
        feed: direct,
        pending: output.pending,
      });
      continue;
    }
    for (let idx162 = 0, list162 = mapGet(itemsOf, name) ?? []; idx162 < list162.length; idx162++) {
      const item = list162[idx162] as (typeof list162)[number];
      const feed = mapGet(feeds.items, item);
      if (feed === undefined) continue;
      const target: Target = {
        ...item,
        cite: () => citeItem(name, item.subject),
        declaration,
        steps: feed.steps,
        whole: false,
        place: { output: name, item: item.subject },
      };
      arrayPush(fed, { target, feed, pending: item.pending });
    }
  }
  return fed;
}

function statusProblems(
  p: ProofView,
  listed: ReadonlyMap<string, ProofOutput>,
  feeds: Feeds,
  targets: readonly Fed[],
  context: Context,
): string[] {
  const { hidden } = context;
  const issues: string[] = [];
  const strongest = new NativeMap<string, number>();
  for (let idx163 = 0, list163 = p.items; idx163 < list163.length; idx163++) {
    const item = list163[idx163] as (typeof list163)[number];
    if (!mapHas(feeds.items, item)) continue;
    mapSet(
      strongest,
      item.output,
      mathMax(mapGet(strongest, item.output) ?? 0, rankOf(item.status)),
    );
  }
  // A redacted item may be the strongest.
  for (let idx164 = 0, list164 = mapEntriesArray(listed); idx164 < list164.length; idx164++) {
    const tuple1051 = list164[idx164] as (typeof list164)[number];
    const name = tuple1051[0];
    const output = tuple1051[1];
    if (output.per === undefined) continue;
    const differs = rankOf(output.status) !== (mapGet(strongest, name) ?? 0);
    const message = `per output status differs from its items: ${citeName(name)}`;
    const item = { output: name };
    if (differs && !isLifted(hidden, LIFTS.perOutputItems, { message, output: item })) {
      arrayPush(issues, message);
    }
  }
  for (let idx165 = 0, list165 = targets; idx165 < list165.length; idx165++) {
    const { target, feed } = list165[idx165] as (typeof list165)[number];
    append(issues, causeProblems(target, feed, hidden, context.ties.uncertain));
  }
  return issues;
}
