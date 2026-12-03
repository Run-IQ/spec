# @run-iq/spec

The rule contract shared by every Run-IQ package. It defines what a rule is, its canonical JSON form, its checksum and fingerprint, how a rule moves between a store and the engine, and the proof that records a decision.

[`@run-iq/core`](https://github.com/Run-IQ/core), [`@run-iq/context-engine`](https://github.com/Run-IQ/context-engine), [`@run-iq/dg`](https://github.com/Run-IQ/decision-graph), [`@run-iq/rule-registry`](https://github.com/Run-IQ/rule-registry) and [`@run-iq/policy-bridge`](https://github.com/Run-IQ/policy-bridge) all use it, so a rule sealed by one is accepted by the others.

## Install

```bash
npm install @run-iq/spec@next
```

The 1.0 line is published under the `next` tag. Depends on `@noble/hashes` and `@noble/curves`. Requires Node.js 20.19 or later.

## Example

```js
import {
  computeRuleChecksum,
  computeRuleFingerprint,
  toStoredPayload,
  fromStoredRecord,
  isEffectiveAt,
} from '@run-iq/spec';

const rule = {
  id: 'shipping-fee',
  version: 1,
  model: 'PERCENTAGE',
  params: { base: 'orderTotal', rate: 0.05 },
  priority: 1,
  effectiveFrom: '2025-01-01',
  effectiveUntil: '2026-01-01',
};

computeRuleChecksum(rule);
// '1a8b4239e0edc51c03709bd61a30de2ff67987d770f66221cd8d88c505492597'

// Store a rule, then read it back
const { payload, checksum } = toStoredPayload(rule);
payload;
// '{"dimensions":{},"effectiveFrom":"2025-01-01","effectiveUntil":"2026-01-01",
//   "id":"shipping-fee","model":"PERCENTAGE","params":{"base":"orderTotal","rate":0.05},"priority":1,"tags":[],"version":1}'
const executable = fromStoredRecord({ id: 'shipping-fee', version: 1, payload, checksum });
executable.effectiveFrom; // '2025-01-01': a civil bound stays a civil date

// effectiveUntil is excluded
isEffectiveAt(rule, new Date('2025-12-31T23:59:59Z')); // true
isEffectiveAt(rule, new Date('2026-01-01')); // false

// Same content under another id, version and window
const copy = {
  ...rule,
  id: 'shipping-fee-2',
  version: 3,
  effectiveFrom: '2025-03-01',
  effectiveUntil: null,
};
computeRuleFingerprint(copy) === computeRuleFingerprint(rule); // true
computeRuleChecksum(copy) === computeRuleChecksum(rule); // false
```

## Rule definition

| Field                                   |                                                                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                    | Non-empty string                                                                                                               |
| `version`                               | Positive integer                                                                                                               |
| `model`                                 | Name of the calculation model                                                                                                  |
| `params`                                | Required. Any JSON value, `null` included                                                                                      |
| `condition`                             | Optional `{ dsl, value }`                                                                                                      |
| `priority`                              | Finite number                                                                                                                  |
| `effectiveFrom`, `effectiveUntil`       | Validity window, see below. `effectiveUntil` is optional                                                                       |
| `timeZone`                              | Optional. The time zone of a civil window: an IANA name, `UTC` or `±HH:MM`                                                     |
| `effectiveOn`                           | Optional pointer to the date the window is checked on (`/$dates/<name>`, `/$item/…`)                                           |
| `output`, `dominanceGroup`, `sourceRef` | Optional strings. `output` names the output the rule contributes to (`value` when absent)                                      |
| `dimensions`                            | Optional. Per dimension, a value (`{ country: 'TG' }`) or `{ ref?, anyOf, except?, match? }`                                   |
| `forEach`                               | Optional. Applies the rule once per element of a collection                                                                    |
| `ruleSet`                               | Optional rule set id (`local` when absent)                                                                                     |
| `tags`                                  | Optional string array                                                                                                          |
| `exceptions`                            | Optional list of exceptions, see below                                                                                         |
| `extensions`                            | Optional object. What a plugin or a pack adds, by name; any JSON values, but a name whose value is `null` is refused (omit it) |

Every other top-level key is refused: `unknown rule field: dominancegroup (did you mean dominanceGroup?)`, whatever its value. A misspelled field would otherwise lose its meaning without a sound, and the checksum, which covers the typo, would not tell. A field the spec does not define goes under `extensions`, which enters the checksum and the fingerprint. An empty `extensions` is the same rule as none, and its checksum. `RESERVED_RULE_FIELDS` lists the names above plus `checksum`, which is ignored.

`normalizeRuleDefinition` turns an input into the canonical definition:

- A bound is a civil date `YYYY-MM-DD`, kept as written, or an instant: a `Date` or a date-time with `Z` or an offset, written `YYYY-MM-DDTHH:MM:SS.sssZ`. Both bounds are of one kind (`INVALID_RULE` otherwise). A date-time without a time zone, such as `2025-01-01T00:00`, throws `INVALID_DATE`.
- Missing `effectiveUntil`, `dimensions` and `tags` become `null`, `{}` and `[]`. Tags are sorted and deduplicated.
- `null` is refused in an optional field, at the top level and in `dimensions` (`sourceRef is null: omit the field instead`, `dimensions.country is null: omit the field instead`), `effectiveUntil` and `checksum` included (a stored rule always has its checksum, so `checksum: null` is refused in both forms): a column that is lost must not widen a rule, and "no end" is written by omitting `effectiveUntil`. `undefined` and an absent key mean the same thing. Inside `params`, `condition.value`, `exceptions` and below the first level of `extensions`, `null` is data; a name of `extensions` whose value is `null` is refused (`extensions.owner is null: omit the field instead`). **Two forms.** What an author writes (`validateRuleDefinition`, `normalizeRuleDefinition`, `toStoredPayload`, the JSON schema) never holds `null`. The normalized form that `normalizeRuleDefinition` returns holds `effectiveUntil: null`, its internal encoding of "no end", and the functions that read a normalized or stored rule accept that one `null` (this is the one list; every other document links here): `computeRuleChecksum`, `computeRuleFingerprint`, `canonicalRulePayload`, `verifyRuleChecksum`, `toExecutableRule`, `fromStoredRecord` and `verifyProof` with `rules`. `validateStoredRuleDefinition` is the validator of that form: it accepts `effectiveUntil: null` and nothing else the authored one refuses, so a consumer that reads rows from a store can list their problems without a false one. Never feed a normalized rule back to an authored function: `normalizeRuleDefinition(normalizeRuleDefinition(r))` throws `effectiveUntil is null: omit the field instead`. No checksum changes. For plugin authors: a value under `extensions` is a value, never an absence; omit the name when it has none, and refuse in your plugin any `null` you cannot give a meaning.
- `checksum` is dropped.
- `exceptions: []` and an absent `exceptions` are the same rule, with the same checksum. In each selector, `ids`, `tags`, `outputs` and `models` are sorted and deduplicated, and empty fields are dropped. The order of the exceptions is kept.

`canonicalize` writes JSON with keys sorted at every depth. `NaN`, `Infinity`, `bigint`, `Map`, `Set`, class instances and cycles throw `NON_SERIALIZABLE` instead of being written as `null` or `{}`. Convert values such as `Decimal` to JSON first. Strings are not Unicode-normalized.

One definition of a `Date` holds everywhere (`canonicalize`, rules, inputs, `isPlainObject`, the dates of a window): an object is a `Date` only if it holds the internal slot of a Date AND its prototype is the `Date.prototype` of this realm, compared in one step (no walk up the chain, so a hostile chain costs one read). A subclass, a Date of another realm and a counterfeit class named `Date` carrying a real slot are not Dates: they are refused with their pointer, and the caller converts them to a string first. An object with no slot is plain whatever its `Symbol.toStringTag` says, and is written as a plain object. An object with the slot under any other prototype (`Object.setPrototypeOf(new Date(0), Object.prototype)`, `null`, `Map.prototype`, a class) is neither: it is refused with its pointer (`a Date with a plain prototype`, `a Date with a foreign prototype`), never written as `{}` nor read as a date.

## Outputs and exceptions

A rule contributes to one named output. Its calculation model declares the output's type and how the contributions of several rules combine:

```js
import { validateOutputDeclaration } from '@run-iq/spec';

validateOutputDeclaration({ type: 'list', combine: 'sum' });
// [ { path: 'output.combine', message: 'output.combine "sum" cannot combine a list output: it applies to number, decimal' } ]
```

The types are `number`, `boolean`, `string`, `enum` (with its `values`, ranked in their order), `list`, `object`, `decimal`, `date` (a civil date, `2028-02-29`) and `dateTime` (a canonical instant, `2026-01-01T00:00:00.000Z`). `sum` combines numbers and decimals; `max` and `min` numbers, decimals, enums, dates and instants; `count` counts the contributions that are `true` into a number; `all` and `any` combine booleans, `union` lists, and `highestPriority` any type. An undeclared output is a number, summed (`DEFAULT_OUTPUT_DECLARATION`).

A declaration may also carry `unit` (a `number` or `decimal` output: `"XOF"`), `empty: true` (an `all` that no rule reached is then `true` instead of undetermined), `sign` (`nonNegative` or `nonPositive`, a `sum` only), `per` (one value per element of a collection, a pointer such as `/foyers/*/personnes`) or `dimension` (a `string` or `enum` output that sets a dimension for the rules after it); `per` and `dimension` are exclusive. A declaration that cannot be satisfied is refused, never accepted silently.

```js
import {
  compareOutputValues,
  emptyOutput,
  normalizeOutputDeclaration,
  sameDeclaration,
} from '@run-iq/spec';

const risk = { type: 'enum', combine: 'max', values: ['minimal', 'limited', 'high', 'prohibited'] };
compareOutputValues('high', 'limited', risk); // 1
emptyOutput({ type: 'boolean', combine: 'all' }); // { status: 'undetermined' }
normalizeOutputDeclaration({
  type: 'decimal',
  combine: 'sum',
  rounding: { increment: '0.01', mode: 'up' },
});
// { type: 'decimal', combine: 'sum', rounding: { scale: 2, mode: 'up' } }
sameDeclaration(
  { type: 'number', combine: 'sum', unit: 'XOF' },
  { type: 'number', combine: 'sum', unit: 'EUR' },
); // false
```

`normalizeOutputDeclaration` gives the one written form of a declaration (`empty: false` and `at: 'output'` are dropped; an increment that is a power of ten from 1 to 10^-20 becomes a `scale`); `sameDeclaration` compares by it. `contributionMatchesDeclaration` checks one rule's contribution (a boolean for a `count`), `valueMatchesOutputType` an output's value. `emptyOutput` is the output no contribution reached: `0`, `"0"`, `[]`, `false`, no value for `max`, `min` and `highestPriority`, and an undetermined `all` unless it declares `empty: true`. Each throws `INVALID_RULE` for a declaration `validateOutputDeclaration` refuses. An output's status is one of `OUTPUT_STATUSES` (`determined`, `provisional`, `conflict`, `undetermined`, from the weakest to the strongest); `joinStatus` gives the stronger of two. The JSON schema `@run-iq/spec/schema/output-declaration.schema.json` accepts the same declarations, except that it cannot refuse a lone UTF-16 surrogate in a text.

A `number` is a binary floating-point value. For an amount, declare `decimal`: its value is an exact decimal written as a canonical string, with no exponent, no trailing zero and no `-0` (`"1234.5"`). The conversion is textual, for any number of digits:

```js
import { isCanonicalDecimal, toCanonicalDecimal } from '@run-iq/spec';

toCanonicalDecimal('0012.50'); // '12.5'
toCanonicalDecimal('-0.0'); // '0'
toCanonicalDecimal('1e3'); // throws SpecError INVALID_DECIMAL: no exponent
isCanonicalDecimal('12.50'); // false
```

Exact decimal arithmetic is exported, on canonical decimal strings, and nothing is ever converted through a JS number:

```js
import {
  addDecimals,
  subtractDecimals,
  multiplyDecimals,
  divideDecimals,
  roundDecimal,
  numberToDecimal,
  MAX_DECIMAL_DIGITS,
} from '@run-iq/spec';

addDecimals('0.1', '0.2'); // '0.3'
subtractDecimals('-1.5', '-1.5'); // '0' (never '-0')
multiplyDecimals('1.5', '-2'); // '-3'
divideDecimals('1', '3', { scale: 2, mode: 'halfUp' }); // '0.33' (the rounding is required)
divideDecimals('10', '4', { increment: '0.5', mode: 'floor' }); // '2.5'
roundDecimal('2.5', { scale: 0, mode: 'halfEven' }); // '2'
numberToDecimal(1e21); // '1000000000000000000000'
```

`sumNumbers(values, rounding?)` is the public exact number sum: `values` must be a dense array of finite numbers, and `rounding` is either omitted or the same `{ scale, mode }` or `{ increment, mode }` form used by `roundDecimal`. It throws `INVALID_NUMBER` naming a non-array, hole, accessor, non-number, non-finite item or overflowing result, and `INVALID_ROUNDING` for a malformed second argument; its work is linear in the digits of the contributions (at most 650 digit steps per contribution), plus validation and one final rounding.

Every decimal argument must be a canonical decimal string (`INVALID_DECIMAL`, naming the argument: `argument 2 of addDecimals is not a canonical decimal`); a number argument a finite number (`INVALID_NUMBER`); a rounding is `{ scale, mode }` or `{ increment, mode }` as an output declares it, without `at` (`INVALID_ROUNDING`; `divideDecimals` has no default precision and refuses a missing rounding); a division by `"0"` is `DIVISION_BY_ZERO`. The results are canonical, never `-0`. **Cost and limit:** addition and subtraction are linear in the digits, and so is a `number` sum (below): each contribution is expanded to the digits of its shortest writing, at most 309 before the point and 325 after it (`1.79e308`, `5e-324`), so at most 650 digit steps per contribution, which is about 4 microseconds each (100 000 contributions of extreme exponent take about 0.4 s on the CI machine; the count is `arithmeticWork()` in the tests); multiplication and division use exact `BigInt` arithmetic on the scaled integers, so their cost is not linear, and is bounded by `MAX_DECIMAL_DIGITS` (100 000 digits, integer and fraction, without the sign and the point) on every operand and on every result, the unrounded exact product and the integer quotient before the rounding included: past it the call throws `LIMIT_EXCEEDED` naming `MAX_DECIMAL_DIGITS`, never a truncated answer. A division is one exact integer quotient with its remainder and one rounding, so `"1" / "0.00000001"` at scale 2 is `"100000000"`. `roundDecimal` is the rounding the verifier uses, behind a validation. A `number` sum (what `verifyProof` recomputes for a `sum` output of type `number`) is exact: each contribution is read as the decimal of its shortest writing, the decimals are added exactly in contribution order, the output's rounding is applied once, and the result is the nearest `number`, never `-0` (`1e20 + 0.1 - 1e20` is `0.1`); a sum that is not a finite number is `invalid` for that output.

A `number` or `decimal` output (not a `count`) can declare `rounding: { scale or increment, mode, at? }`: `scale` decimal places (0 to 20) or `increment` a step (a canonical decimal string greater than 0 with at most 20 digits before its point and 20 after it: `"0.05"`, `"10"`; on a `decimal` output only, except a power of ten from 1 to 10^-20, which is a scale), `mode` one of `halfUp`, `halfDown`, `halfEven`, `up`, `down`, `ceiling`, `floor`, and `at` either `output` (the combined value, the default) or `contribution` (each contribution, before combining).

A rule reads the outputs computed before it through the reserved variable `$outputs` (`OUTPUTS_VARIABLE`): `$outputs.x` is output `x`. Output names starting with `$` are reserved: a rule `output`, a `shortCircuit` output or a selector `outputs` entry that starts with `$` is refused (`INVALID_RULE`).

A rule can carry exceptions that apply when the rule itself applies:

| Kind                                               | Effect                                                         |
| -------------------------------------------------- | -------------------------------------------------------------- |
| `{ kind: 'inhibit', targets }`                     | The targeted rules do not apply                                |
| `{ kind: 'substitute', targets, params }`          | The targeted rules apply with `params` deep-merged into theirs |
| `{ kind: 'shortCircuit', output, value, reason? }` | The output takes `value`, whatever other rules contribute      |

`targets` is a selector: `{ ids?, tags?, dimensions?, outputs?, models? }`. Fields combine by AND, the values of one field by OR, and a selector must constrain at least one field. `matchesSelector(rule, targets)` implements it. A rule of the reserved model `@run-iq/exception` (`EXCEPTION_MODEL`) computes nothing: it has a non-empty `exceptions` list and no `output`.

```js
import { EXCEPTION_MODEL, matchesSelector, normalizeRuleDefinition } from '@run-iq/spec';

// `rule` is the shipping-fee rule of the first example
const waiver = {
  id: 'free-shipping-members',
  version: 1,
  model: EXCEPTION_MODEL,
  params: {},
  priority: 10,
  effectiveFrom: '2025-01-01',
  exceptions: [{ kind: 'inhibit', targets: { ids: ['shipping-fee'] } }],
};
matchesSelector(normalizeRuleDefinition(rule), waiver.exceptions[0].targets); // true
```

## Validity window

A rule is in force on `[effectiveFrom, effectiveUntil)`: `effectiveUntil` is excluded, so a successor can start exactly when its predecessor ends. A rule for the single day 2025-03-01 has `effectiveFrom: '2025-03-01'` and `effectiveUntil: '2025-03-02'`. `effectiveUntil` must be after `effectiveFrom`, otherwise the rule is refused (`INVALID_RULE`).

`isEffectiveAt(rule, at)` implements the window: a civil bound is compared with the civil date of `at` in the rule's `timeZone` (`UTC` when absent). For an IANA zone, use `windowContains` with a calendar. In this release only the checksum and validation use it: `@run-iq/core` still applies `effectiveUntil` inclusively when filtering rules, and so does the store resolution of `@run-iq/context-engine`. They move to this window in later phases of the redesign (see [docs](docs/2026-10-30-refonte-run-iq-design.md)).

## Checksum and fingerprint

- `computeRuleChecksum(rule)` is the sha256 hex of the canonical definition. It covers every field, including `id`, `version`, the dates and the extensions. `verifyRuleChecksum(rule)` compares it with `rule.checksum` and returns a boolean. It throws `SpecError` when the rule is malformed or has no string `checksum`, so a broken rule is never reported as a plain mismatch.
- `computeRuleFingerprint(rule)` hashes the same canonical definition without `id`, `version`, `effectiveFrom` and `effectiveUntil`. Two rules with the same content get the same fingerprint, however their data is written. `@run-iq/context-engine` uses it to detect a rule saved twice.

## Stored and executable rules

- `toStoredPayload(rule)` returns `{ payload, checksum }`: the canonical JSON of the definition and its sha256. A `checksum` in the input is ignored.
- `fromStoredRecord({ id, version, payload, checksum })` returns an `ExecutableRule`, with `dimensions` always present; a civil bound stays a `YYYY-MM-DD` string and an instant bound becomes a `Date`. It throws `SpecError` (`INVALID_RULE`) with a message naming the rule, `Stored rule <id>@<version>: <reason>`, when the payload is not JSON, its `id` or `version` differ from the record, it is not canonical, the definition is invalid, or the checksum does not match.
- `toExecutableRule(rule)` builds an `ExecutableRule` and seals it with a fresh checksum. To re-seal a rule you loaded, check it with `verifyRuleChecksum` first.

## Validation

`validateRuleDefinition(value)` never throws. It returns every problem found, each with the path of the offending field:

```js
import { validateRuleDefinition } from '@run-iq/spec';

validateRuleDefinition({
  id: 'r1',
  version: 1,
  model: 'PERCENTAGE',
  priority: 1,
  effectiveFrom: '2025-01-01T00:00',
  params: { rates: [0.1, NaN] },
});
// { valid: false,
//   errors: [ ...the messages below ],
//   issues: [
//     { path: 'params.rates[1]', message: 'Value at "params.rates[1]" cannot be serialized to canonical JSON: NaN' },
//     { path: 'effectiveFrom', message: 'effectiveFrom must be a Date, a civil date YYYY-MM-DD or an instant YYYY-MM-DDTHH:MM:SS[.sss] with Z or ±HH:MM, in the years 0000 to 9999; got "2025-01-01T00:00"' } ] }
```

The JSON schema `@run-iq/spec/schema/rule-definition.schema.json` (draft 2020-12) accepts the same definitions, except that it cannot check that `effectiveUntil` is after `effectiveFrom`.

## Decision proofs

A proof records one decision without its input: the digest of the input, the rules received with their checksums, the engine and plugin versions, the outputs, and the trace (rules applied, rules skipped, rules pending, exceptions, facts read). `@run-iq/core` builds it; `verifyProof` checks it without running anything.

Rule references that identify one version are explicit. An output `selected` reference and every `exceptions[].affected` reference carry both `ruleId` and a positive-integer `version`, for example `{ ruleId: 'shipping-fee', version: 1 }`. Contributor and pending lists remain id-only because they describe contribution order across the listed rule versions.

```js
import {
  computeInputDigest,
  computeRuleChecksum,
  createSigningKeyPair,
  deriveInputSeed,
  redactProof,
  sealProof,
  signProof,
  verifyProof,
} from '@run-iq/spec';

// The secret stays with the producer (32 bytes or more); never put it or the seed in a proof.
const secret = crypto.getRandomValues(new Uint8Array(32));
const seed = deriveInputSeed(secret, 'order-42');
const input = {
  data: { orderTotal: 200 },
  meta: {
    tenantId: 'shop',
    dates: { effective: '2025-06-01' },
    tags: [],
    dimensions: {},
    context: {},
    assertions: {},
  },
};

const proof = sealProof(
  {
    format: 'run-iq.proof/1',
    requestId: 'order-42',
    evaluatedAt: '2025-06-01',
    sealedAt: '2025-06-01T10:00:00.000Z',
    inputDigest: computeInputDigest(input, seed),
    inputSalted: true,
    timeZone: 'UTC',
    ruleSets: [{ kind: 'local' }],
    versions: {
      engine: '1.0.0-next.1',
      plugins: {},
      dsls: {},
      models: { PERCENTAGE: '1.0.0' },
      components: [],
    },
    strata: [['fee']],
    rules: [
      {
        id: 'shipping-fee',
        version: 1,
        checksum: computeRuleChecksum(rule),
        ruleSet: 'local',
        priority: 1,
      },
    ],
    outputs: [
      {
        name: 'fee',
        type: 'number',
        combine: 'sum',
        status: 'determined',
        value: 10,
        contributors: ['shipping-fee'],
        pending: [],
      },
    ],
    items: [],
    applied: [
      {
        ruleId: 'shipping-fee',
        version: 1,
        model: 'PERCENTAGE',
        output: 'fee',
        contribution: 10,
        status: 'determined',
        stratum: 0,
      },
    ],
    skipped: [],
    pending: [],
    exceptions: [],
    factsRead: [{ path: '/orderTotal' }],
    missingFacts: [],
    readsUndeclared: [],
  },
  seed,
);
verifyProof(proof);
// { status: 'consistent', issues: ['unsigned', 'rules not checked: pass rules to compare checksums, priorities and carriers',
//   'conditions and amounts not checked: verifyProof does not replay the decision'] }

const { privateKey, publicKey } = createSigningKeyPair();
const signed = signProof(proof, privateKey, 'shop-server');
const trustedKeys = { 'shop-server': publicKey };
verifyProof(signed, { trustedKeys, rules: [rule] });
// { status: 'authentic', issues: ['conditions and amounts not checked: verifyProof does not replay the decision'] }
verifyProof(signed, { trustedKeys, rules: [] }); // { status: 'invalid', issues: ['rule missing: shipping-fee@1'] }

// Hide the facts read: the digest, and so the signature, still hold.
const shared = redactProof(signed, (section) => section === 'factsRead');
shared.factsRead; // [{ redacted: '<the hash of its leaf>' }]
verifyProof(shared, { trustedKeys });
// { status: 'authentic-redacted', issues: ['redacted entries: 1', 'rules not checked: …', 'conditions and amounts not checked: …'], redacted: 1, lifted: [] }

signed.outputs[0].value = 0;
verifyProof(signed, { trustedKeys });
// { status: 'invalid', issues: ['digest mismatch', 'output value does not follow from its contributions: fee'] }
```

Show one fact of the input, and prove another absent, to someone who holds only the proof:

```js
import { discloseFacts, verifyFactDisclosure } from '@run-iq/spec';

const disclosure = discloseFacts(input, seed, ['/data/orderTotal'], ['/data/coupon']);
verifyFactDisclosure(disclosure, signed.inputDigest);
// { valid: true, issues: [], facts: { '/data/orderTotal': 200 }, lists: {}, absent: ['/data/coupon'] }
```

A reviewer who checked the proof cosigns its digest with a key of their own, apart from the proof:

```js
import { createAttestation, verifyAttestation } from '@run-iq/spec';

const reviewer = createSigningKeyPair();
const cosignature = createAttestation(signed.digest, reviewer.privateKey, 'auditor-7', {
  role: 'human-review',
});
verifyAttestation(cosignature, signed.digest, { 'auditor-7': reviewer.publicKey }); // { status: 'authentic', issues: [] }
verifyAttestation(cosignature, signed.digest, {}); // { status: 'consistent', issues: ['untrusted key'] }
```

Use opaque identifiers. The header of a proof is never redacted, so `requestId` is shown to everyone who sees the proof. A subject names the element it is about (`/orders/@a7`), and a disclosure shows the keys next to a disclosed fact: keys such as names or tax numbers stay visible until their entries are redacted. Prefer ids (`order-42`, `a7`) to personal data in request ids, element keys and identity keys.

- `computeInputDigest(input, seed)` commits to the leaf count and the root of a Merkle tree (RFC 6962) with one salted leaf per value of the input: a scalar, a list or an empty object, at its JSON pointer. `deriveInputSeed(secret, requestId)` gives each request its own seed; with `UNSALTED_SEED` (32 zero bytes) the salts are public and anyone holding the input can recompute the digest. `inputLeaves` and `inputLeafHash` expose the leaves; `merkleRoot`, `inclusionPath` and `verifyInclusion` build and check the tree; `verifyInputInclusion` checks a disclosed leaf against the digest. `computeIdempotencyDigest({ input, options })` is the unsalted digest a decision store keeps to recognise a retry; it is never published.
- `sealProof(content, seed)` salts each entry of the ten sections (the first 16 bytes of `HMAC-SHA256(seed, 'proof:' + section + ':' + index)`) and sets `digest`: the leaf count and RFC 6962 root of a tree whose first leaf is the header (the proof without its sections, `digest` and `signature`, holding `counts`, the number of entries of each section) and whose other leaves are the entries, section by section (`proofLeafHashes`). `seed` defaults to `UNSALTED_SEED`; `inputSalted` must say which. Every list must already be in its one order (by name, by rule, by pointer, as the format fixes it): an unsorted list is refused (`factsRead not sorted at 1`), never sorted for the producer, so one decision has one digest.
- `redactProof(proof, hide)` replaces each entry `hide(section, index)` picks with `{ redacted: <hash of its leaf> }`: the digest and the signature still hold, and `verifyProof` checks what is left (`redacted: n`, the notice `redacted entries: n`). What a redacted entry hides can never be checked, so a redacted proof is at best `authentic-redacted` (signed by a trusted key) or `consistent-redacted`, never `authentic`. A check that a hidden entry could satisfy is lifted rather than failed, and named in `lifted` (`{ check, redacted }`) and in a notice (`check lifted: output value from its contributions (applied redacted)`). The problems lifted must fit the hidden entries: each needs an entry, in a section whose hidden entry could change what the check computed, carrying what would explain it (a rule, an output), distinct ones where one entry could not explain both; if k hidden entries cannot explain them all, every problem is reported and the proof is `invalid`. A redaction of a proof that is not `invalid` is never `invalid`. Only a proof sealed with a secret seed can be redacted. `proofLeafHash(leaf, format)` and `verifyProofInclusion(digest, size, index, leafHash, path, format)` check one entry against the signed digest without the other leaves, hashed under the proof's own `format`.
- `discloseFacts(input, seed, present, absent)` shows the leaves of the input tree at and below each `present` pointer, with their audit paths, and proves each `absent` pointer absent by the two leaves around it. `verifyFactDisclosure(d, inputDigest)` checks it against the input digest alone and never throws. Only a salted input can be disclosed. A neighbour leaf shows its pointer and its rank, never its value.
- `signProof` signs the `digest` string with ed25519 and stores the signature in base64url. It refuses a proof whose digest does not match its content. Keys are hex strings.
- `createAttestation(digest, privateKey, keyId, { role?, at? })` returns a detached cosignature (`run-iq.attestation/1`): `{ format, kind: 'cosignature', subject: { proofDigest }, keyId, role?, at, signature }`, the signature covering the canonical JSON of the rest. `verifyAttestation(a, digest, trustedKeys)` returns a verdict for every attestation (it throws `VerifyOptionsError` only for a mistake of the caller in its arguments: a `digest` that is not 64 lowercase hex characters, `trustedKeys` that are missing (`undefined`; `{}` trusts none), not an object of keys, a malformed key): `authentic` under a trusted key, `consistent` under an unknown one, `invalid` for another proof or a bad signature. `kind` is open, but a kind this version does not verify (`timestamp`, `revocation`, any later kind) is `invalid` (`attestation kind not supported: timestamp`): it is never a weak yes. A `{ keyId }` subject is about a key, never about a proof digest, so it is `invalid` too (`attestation not about this proof`). What a later kind needs beyond the envelope goes in `claims`, the one optional member reserved for it: a plain JSON object, covered by the signature and never interpreted by this version; a cosignature takes none, and any other member is refused. **Only `authentic` on a `cosignature` attests the proof whose digest you pass.** `consistent` means a cosignature of that proof whose signing key you do not trust. Every other attestation is `invalid`: its envelope and its signature are still checked, so every problem is listed. The JSON schema `@run-iq/spec/schema/attestation.schema.json` accepts the same attestations, except for what its description lists (lone surrogates, numbers, depth and number of values in `claims`, the kind, the subject against the digest expected, the signature).
- `verifyProof` throws only for a mistake of the caller in its options (`VerifyOptionsError`, code `INVALID_OPTIONS`, the option named); any problem of the proof is a verdict. A proof is `invalid` if it cites a rule its `rules` does not list (in the trace, the output contributors or the exceptions); `sealProof` and `signProof` refuse such a proof. A proof is `authentic` only when its digest matches and a trusted key signed it. An unsigned proof, or one signed by a key not in `trustedKeys`, is at best `consistent`; a key in `trustedKeys` that is malformed is the caller's mistake and throws (`options.trustedKeys.shop-server is malformed`). With `rules`, the set of `{ id, version, checksum }` must equal the proof's `rules`; with redacted rules, they are compared by number and the proof is at best `consistent-redacted`.
- Pending carriers that did not fire may carry sorted `shortCircuits` output names alongside `output`; each name is an undetermined cause, and a lower pending carrier is settled only by an imposed carrier that strictly outranks it by precedence and priority. `PENDING_DOMINANT` records `fired: false`; `DOMINATED` carriers record no exceptions, and selected targets may be excluded `DOMINATED` or `RULE_CONFLICT` while never being applied.
- **What each call to `verifyProof` checks.** Never more than the verdict says; whatever a call did not check is a notice in `issues`, under every verdict but `invalid`. Without `rules`: the shape, the digest, the internal consistency and the signature, and the notice `rules not checked: pass rules to compare checksums, priorities and carriers`. With `rules`: also the rules against their checksums and priorities, the carriers against their definitions and, from the definitions alone, without executing anything: a rule applied or pending outside its window at `evaluatedAt` (`rule applied outside its window: r1@1`), an `INACTIVE_DATE` exclusion while the window holds `evaluatedAt`, an applied `model` or an `output` that is not the definition's, `CONDITION_FALSE` for a rule without a condition, `DIMENSION_MISMATCH` for a rule without dimensions, and `NOT_REQUESTED` for an output the header's `requested` names (or while it names none, or with no `output`). `evaluatedAt` is `meta.dates.effective`, the reference date of a rule without `effectiveOn`: an engine seals no other date there. The window is compared only for a rule without `effectiveOn`, in the time zone of the rule, then of its rule set, then of the decision, and only where this version can say. `UTC` and `±HH:MM` are exact. For an IANA zone each bound of a civil window decides on its own: an instant a day or more from a bound is on the same side of it in every zone (the offset of a zone stays within −24:00 and +24:00; Sitka before 1867 is +14:58), so a rule applied five years outside its window under `Europe/Paris` is `invalid`, and a one-day window holds its afternoon. Inside the day around a bound, the offset of the zone at that instant is read from the runtime (`Intl`, local mean times included) and the window is decided; given `options.calendar` (a `CivilCalendar`, as `windowContains` takes), the calendar decides instead. A zone the runtime does not know is a notice (`window not checked: r1@1 (zone Mars/Olympus unknown to this verifier)`), and so is everything the runtime cannot do (below). The other undecidable windows are named too (`(no evaluatedAt)`, `(effectiveOn is /$dates/birth)`, `(the day holds the bound of the window)`); rules with one kind of cause share one notice (`window not checked for 150 rules (effectiveOn is not the decision date): r000@1, … and 145 more`), so the number of notices of a verdict is fixed. **Rule of verdicts: `invalid` means the proof is wrong; what the verifier cannot check is a notice that names it; a mistake of the caller throws.** Inside the band, the exact offset decides only when the `tzdata` component of the proof and the release of this runtime (`process.versions.tz`) are the same: otherwise `window not checked: r1@1 (tzdata 2026c of the proof, 2025c here)` (or `no tzdata recorded by the engine`, `this runtime does not name its tzdata`); a decision outside the bands needs no database. `verifyProof` needs `Intl` with time zones and the `longOffset` form (every Node.js 20.19 and later). Every fault of the runtime is a notice that names what could not be checked, never `invalid`: `window not checked: r1@1 (this runtime cannot read time zone offsets)` (no time zones, an offset text it cannot read, a formatter that throws), `(this runtime has no time zone data)` (a runtime that knows `UTC` only), and `(this runtime does not name its tzdata)` (`process.versions` unreadable or without `tz`). Only the `tzdata` component the engine recorded counts: a proof holds one (two make it `invalid`: it does not say which decided), and a `tzdata` declared by a plugin or a model is never used to decide. A proof that names more than `options.maxProofTimeZones` zones (default 64) is `invalid`. A calendar that throws, or answers with something that is not a date, is the caller's mistake and throws (`options.calendar is not usable: <message>`); another unexpected failure of a check is `invalid` (`window check failed: <message> (r1@1)`). A reason of exclusion it cannot decide, unknown ones included (reasons are open), is named once (`reason not checked: TAG_MISMATCH`); `INHIBITED`, `SHORT_CIRCUITED` and `RULE_CONFLICT` are verified against the exceptions and get no notice. Redacted `applied`, `skipped` and `pending` entries cannot be compared with their rules, and are counted in a notice (`2 applied entries redacted: not checked against rules`). Every key of `trustedKeys` is read: a malformed one throws (`options.trustedKeys.<id> is malformed`), whoever signed. Every verdict that is not `invalid` carries `conditions and amounts not checked: verifyProof does not replay the decision`: conditions and amounts are checked by replay only, which this function is not. The notices are few (one per kind of cause, twenty reasons then a count), so a verdict that is not `invalid` never reaches the 100-message bound; when an `invalid` one does, the redaction notices are kept, the other findings give way, and a last notice says how many were left out (`further problems not listed (limit 100): 12 left out`), only when some were. Every mistake of the caller in the options throws `VerifyOptionsError` (code `INVALID_OPTIONS`, the option named), before the proof is read (a calendar that throws or answers badly is found while the windows are checked), and is never a verdict on a proof: options that are not an object, a key `verifyProof` does not know (`options.calender is not an option (did you mean calendar?)`), an option that cannot be read, a calendar that is not one or that throws, `trustedKeys` that are not keys (a malformed key included), a `rules` list that is not a list, holds a rule that is not valid or lists a rule twice, and a `maxProofTimeZones` that is not a positive integer. The options have a budget of their own (10 000 000 values, the rules given counted with their `params`): over it the call throws, and nothing a caller passes can make a correct proof `invalid`. An error thrown by the caller's calendar is wrapped (its text cut at 1024 code units); `VerifyOptionsError` is recognised across entries, and only the errors this package created are trusted as its own.
- `strata` lists the outputs of each evaluation stratum, in order: `[['fee']]` when no rule reads an output. Each entry of `applied`, `skipped`, `pending` and `exceptions` carries its `stratum`, the index in `strata`. A proof is `invalid`, and `sealProof` and `signProof` refuse it, when an output is in no stratum or in two, a stratum names an unknown output, a `stratum` is out of range, or an applied rule's output is not in its stratum (`step stratum mismatch: id@version`); likewise for a `decimal` output whose value, or an applied contribution or `unrounded` value for it, is not a canonical decimal string (`decimal value not canonical: name`).
- `validateProof(value)` checks the shape only, with the same `{ errors, issues }` as `validateRuleDefinition`. The JSON schema `@run-iq/spec/schema/decision-proof.schema.json` accepts the same proofs, except for what its description lists (a rule listed twice, a redacted leaf repeated, a section whose length is not its count, lone surrogates, the dates of a time segment, the depth and count of values).
- The `digest` of a pack in `ruleSets` is declared by the caller: the proof digest commits to it, but nothing compares it with the rules of the pack before the pack registry of phase 5. The version of a `tzdata` component in `versions.components` is the name of an IANA database release (`2026c`), so a verifier in another language pins the same release.

## Browser entry

`@run-iq/spec/canonical` imports no Node.js module. It exports everything except `computeRuleChecksum`, `verifyRuleChecksum`, `computeRuleFingerprint` and the stored-rule conversions, so proofs are verified in a browser too. `sha256Hex` is a portable sha256 (`@noble/hashes`), so the checksum is computed the same way in a browser:

```js
import { canonicalRulePayload, sha256Hex } from '@run-iq/spec/canonical';

const checksum = sha256Hex(canonicalRulePayload(rule));
// checksum === computeRuleChecksum(rule)
```

## Errors

A function that fails throws `SpecError` with a `code`: `NON_SERIALIZABLE` (with the `path` of the value), `INVALID_DATE`, `INVALID_RULE`, `INVALID_PROOF`, `INVALID_KEY`, `INVALID_DECIMAL`, `INVALID_PATH`, `INVALID_INPUT`, `INVALID_REFERENTIAL`, `INVALID_DISCLOSURE`, `INVALID_ATTESTATION`, `INVALID_OPTIONS`, `INVALID_NUMBER` (a number argument that is not a finite number, or a sum that is not), `INVALID_ROUNDING` (a rounding that is not a valid one), `DIVISION_BY_ZERO` or `LIMIT_EXCEEDED` (a decimal past `MAX_DECIMAL_DIGITS`). `INVALID_OPTIONS` is thrown as `VerifyOptionsError` (a `SpecError`, with `.option` naming the argument: `options.rules[2]`, `trustedKeys.k1`, `proofDigest`) by `verifyProof` and `verifyAttestation` for a mistake of the caller in their arguments, before the arguments are used (a calendar that throws is found when the windows are checked); test `error instanceof VerifyOptionsError` (it holds across every entry, ESM or CJS) or `error.code === 'INVALID_OPTIONS'`. Six verifiers never throw for what they are given to verify: `verifyProof`, `verifyFactDisclosure` and `verifyAttestation` return their verdict (a mistake of the caller in the arguments of the first and the last excepted), and `verifyInclusion`, `verifyInputInclusion` and `verifyProofInclusion` return `false` for anything they cannot check (`verifyRuleChecksum` throws for a malformed rule, as said above). `instanceof SpecError` holds across the two entries and across ESM and CommonJS copies.

## Threat model

What this package defends against, and what it does not.

- **Two attackers, one line (ruling of 15 November 2026).**
  - **Data only: in scope, and it must hold.** Values reach spec through proofs, rules or any JSON, and a buggy merge elsewhere in the process may have polluted a prototype with **plain data values** (`Object.prototype.x = 1`, `Array.prototype[0] = 'x'`, a read-only one, a `__proto__` key in parsed JSON). Verdicts, checksums and digests of spec's own code do not change under that. `src/intrinsics.ts` captures the built-ins and the host reads; the iteration protocol is never run on data; no inherited property is read (option bags, descriptors and internal copies have no prototype, fields and array elements are read as own data, a hole or an accessor in an array is refused with its pointer, `in` and `for ... in` are not used); a key spec writes that the object does not own is defined, never assigned (`append`, `defineValue`), so a prototype that holds it, writable or not, catches nothing; what spec hands back has the ordinary prototypes. The repository enforces it: `eslint-rules/no-live-builtins.mjs` (with `no-restricted-globals`) fails the lint on a live built-in or host global, a destructured method, `instanceof`, `in`, `for ... in`, a literal index on an array and every use of the iteration protocol, and has a test of its own (`tests/lint-rule.test.ts`, one fixture per pattern); `tests/intrinsics-patched.test.ts` patches every captured built-in to throw and checks that every capture has a row; `tests/audit-9k5-r7.test.ts` and `tests/heavy/prototype-pollution.test.ts` plant every property name `src/` uses, with several kinds of plain value, writable or read-only, on `Object.prototype`, and indices, `ledger` and the error keys on the other prototypes, and check that no result moves.
  - **Code in the same realm after load: out of scope for phase 2.** Setters, getters, Proxies, swapped prototypes and patched built-ins planted by code running in the process cannot be stopped by an in-process verifier: code that can do that can also patch the caller that reads the verdict. The captured intrinsics stay as defence in depth, and the probes that show the limit are `it.fails` (`tests/audit-9k5-r8.test.ts`, with a pointer to the ruling). The answer is isolation (phase 3: a separate process, realm or sandbox).
- **A process patched before it loaded.** A process whose built-ins were patched before this package loaded belongs to the attacker: no library can defend itself there.
- **Not captured: the signature and hash dependencies.** `@noble/hashes` and `@noble/curves` call the live built-ins. A process whose built-ins were patched after load can make them accept what they should refuse: it can get `authentic` for a forged proof (a key decoded as another, a digest encoded as another), and, since the hash feeds spec's own checksums and digests, `computeRuleChecksum`, `sealProof` and every digest can change too. Same-realm code that patches built-ins after spec loads is the same attacker as a hostile plugin, and the phase 3 sandbox answers it (verification in a fresh realm, see the owner decision on plugins). Until then, **to verify in a hostile process, verify in a separate process or worker.** Two probes keep this limit visible (`tests/audit-9k5-r7.test.ts`, `it.fails`): the day it closes, they fail and say so.
- **Not captured: a value's own conversions** (`toString`, `valueOf`, `Symbol.toPrimitive` of a caller's object): spec reads values as data and never calls them.
- **Fake timers.** A `Date` built after `vi.useFakeTimers()` replaced `globalThis.Date` is an instance of the fake class, a subclass of the real one: it is not a `Date` of this package (the prototype must be `Date.prototype`) and is refused with its pointer (`a Date with a foreign prototype`). Fake the timers only (`toFake` without `'Date'`), build the dates before the clock, or pass strings. `createAttestation` reads the real clock for its default `at`: pass `at` to control it.
- **Errors of the caller.** A `SpecError` or `VerifyOptionsError` a caller builds and throws from a getter, a Proxy trap or a calendar is described and cut like any other thrown value; only the errors a call raised itself are rethrown as its own (a module-private `WeakSet`, filled during that call only).

## Documents

[docs/](docs) holds the redesign document, the study notes, and the [phase 1](docs/phase-1-changes.md) and [phase 2](docs/phase-2-changes.md) changes.

## License

MIT License. See [LICENSE](LICENSE).
