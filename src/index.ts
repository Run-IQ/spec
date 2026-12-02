/**
 * @run-iq/spec: the canonical form of a Run-IQ rule, its checksum and its fingerprint, the
 * stored and executable forms of a rule, and its validator (`validateRuleDefinition`, which
 * agrees with `schema/rule-definition.schema.json`); the rule exception format
 * (`RuleException`, `matchesSelector`), the output declarations (`OutputDeclaration`,
 * `normalizeOutputDeclaration`, `sameDeclaration`, `emptyOutput`, `compareOutputValues`), their
 * statuses (`OutputStatus`, `joinStatus`) and exact decimals (`isCanonicalDecimal`,
 * `toCanonicalDecimal`); the decision proof format
 * (`sealProof`, `signProof`, `verifyProof`, and `validateProof`, which agrees with
 * `schema/decision-proof.schema.json`; `PROOF_FORMATS`, `ERROR_CAUSES`), its tree of salted
 * leaves (`proofLeafHashes`, `proofLeafHash`, `verifyProofInclusion`) and the redaction of its
 * entries (`redactProof`); JSON pointers
 * (`parsePointer`, `comparePointers`), subjects (`isSubject`, `subjectContains`) and the
 * reserved `$` names (`ENGINE_VARIABLES`, `isReservedName`); civil time (`CivilDate`, `Instant`,
 * `toReferenceDate`, `isTimeZone`, `CivilCalendar`), rule windows (`windowContains`) and
 * coexisting versions (`findOverlappingVersions`); structured dimensions (`DimensionSpec`,
 * `matchDimension`) and dated referentials (`Referential`, `validateReferential`, which agrees
 * with `schema/referential.schema.json`, `resolveMembership`, `computeReferentialDigest`);
 * collections (`ForEach`, `OrderKey`) and rule sets (`LOCAL_RULE_SET`, `qualifyName`,
 * `isRuleSetId`, `isPackId`, `packIdProblem`); the decision input (`ProofInput`,
 * `validateProofInput`, which agrees with `schema/proof-input.schema.json`), the provenance of
 * its facts (`FactAssertion`, `governingAssertion`, `isProvisionalAssertion`,
 * `computeAssertionDigest`) and temporal facts (`TemporalValue`, `validateTemporalFact`); the
 * input tree (`computeInputDigest`, a salted RFC 6962 Merkle root committed with its leaf
 * count: `deriveInputSeed`, `UNSALTED_SEED`, `inputLeaves`, `inputLeafHash`,
 * `verifyInputInclusion`), the disclosure of some of its facts and the proof that others are
 * absent (`discloseFacts`, `verifyFactDisclosure`, which agrees with
 * `schema/fact-disclosure.schema.json`; `DISCLOSURE_FORMAT`), the Merkle trees it rests on
 * (`merkleRoot`, `inclusionPath`, `verifyInclusion`) and the idempotency digest of a request
 * (`computeIdempotencyDigest`); and detached attestations of a proof (`createAttestation`,
 * `verifyAttestation`, which agrees with `schema/attestation.schema.json`; `ATTESTATION_FORMAT`).
 *
 * Inputs must be plain JSON data: plain objects, arrays, strings, finite numbers, booleans,
 * null, and `Date` objects (any realm). Values such as `Decimal` (decimal.js), Luxon
 * `DateTime`, Map or Set are refused with `SpecError` (`NON_SERIALIZABLE`): convert them to
 * JSON (for example a decimal string) before calling. Strings are not Unicode-normalized, and a
 * string or key holding a lone UTF-16 surrogate is refused. `canonicalize` is JCS (RFC 8785).
 *
 * @packageDocumentation
 */
export { canonicalize, canonicalizeAt } from './canonical.js';
export type { JsonValue } from './canonical.js';
export { SpecError, VerifyOptionsError } from './errors.js';
export type { SpecErrorCode } from './errors.js';
export {
  comparePointers,
  contextToInputPointer,
  formatPointer,
  parsePointer,
} from './path/pointer.js';
export type { JsonPointer } from './path/pointer.js';
export { elementSegment, groupSegment, isSubject, subjectContains } from './path/subject.js';
export type { Subject } from './path/subject.js';
export { ENGINE_VARIABLES, isReservedName } from './reserved.js';
export { sha256Hex } from './hash.js';
export { RESERVED_RULE_FIELDS } from './rule/definition.js';
export type {
  RuleCondition,
  RuleDefinition,
  RuleDefinitionBase,
  RuleDefinitionInput,
  RuleDefinitionInputBase,
} from './rule/definition.js';
export { EXCEPTION_MODEL, matchesSelector } from './rule/exceptions.js';
export type { RuleException, RuleSelector } from './rule/exceptions.js';
export type { ForEach, OrderKey, OrderKeyType } from './rule/forEach.js';
export {
  isPackId,
  isRuleSetId,
  LOCAL_RULE_SET,
  packIdProblem,
  qualifyName,
} from './rule/ruleSet.js';
export { matchDimension, resolveMembership } from './referential/membership.js';
export type { DimensionMatch } from './referential/membership.js';
export { REFERENTIAL_FORMAT } from './referential/types.js';
export type { Membership, Period, Referential, ReferentialMember } from './referential/types.js';
export {
  computeReferentialDigest,
  normalizeReferential,
  validateReferential,
} from './referential/validate.js';
export type { ReferentialLimits } from './referential/validate.js';
export type { DimensionSpec, DimensionSpecInput } from './rule/dimensions.js';
export { normalizeRuleDefinition } from './rule/normalize.js';
export { canonicalRulePayload } from './rule/payload.js';
export { computeRuleChecksum, verifyRuleChecksum } from './rule/checksum.js';
export { computeRuleFingerprint } from './rule/fingerprint.js';
export { isEffectiveAt } from './rule/effective.js';
export { windowContains } from './rule/window.js';
export type { RuleWindow } from './rule/window.js';
export { findOverlappingVersions } from './rule/versions.js';
export type { VersionedRuleWindow, VersionOverlap, VersionOverlapReport } from './rule/versions.js';
export {
  isCivilDate,
  isInstant,
  isTimeZone,
  normalizeTimeZone,
  toReferenceDate,
} from './time/civil.js';
export type { CivilCalendar, CivilDate, Instant } from './time/civil.js';
export type { ExecutableRule, ExecutableRuleBase } from './rule/executable.js';
export type { StoredRuleRecord } from './rule/stored.js';
export { fromStoredRecord, toExecutableRule, toStoredPayload } from './rule/convert.js';
export { validateRuleDefinition, validateStoredRuleDefinition } from './rule/validate.js';
export type { RuleValidationIssue } from './rule/validate.js';
export {
  contributionMatchesDeclaration,
  DEFAULT_OUTPUT,
  DEFAULT_OUTPUT_DECLARATION,
  emptyOutput,
  normalizeOutputDeclaration,
  OUTPUTS_VARIABLE,
  sameDeclaration,
  validateOutputDeclaration,
  valueMatchesOutputType,
} from './decision/output.js';
export type { CombineStrategy, OutputDeclaration, OutputType } from './decision/output.js';
export type { OutputRounding, RoundingMode } from './decision/rounding.js';
export { joinStatus, OUTPUT_STATUSES } from './decision/status.js';
export type { OutputStatus } from './decision/status.js';
export { compareOutputValues } from './decision/compare.js';
export {
  isCanonicalDecimal,
  MAX_DECIMAL_DIGITS,
  numberToDecimal,
  toCanonicalDecimal,
} from './decision/decimal.js';
export {
  addDecimals,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  sumNumbers,
  subtractDecimals,
} from './proof/arithmetic.js';
export { PROOF_FORMAT, PROOF_SECTIONS } from './proof/types.js';
export { PROOF_FORMATS } from './proof/formats.js';
export { ERROR_CAUSES } from './proof/carriers.js';
export type { ErrorCause } from './proof/carriers.js';
export type {
  DecisionProof,
  LiftedCheck,
  ProofCounts,
  ProofBounds,
  ProofComponent,
  ProofException,
  ProofFactRead,
  ProofHeader,
  ProofInput,
  ProofItem,
  ProofMissingFact,
  ProofOutput,
  ProofPending,
  ProofRuleRef,
  ProofRuleSet,
  ProofSection,
  ProofSelection,
  ProofSkip,
  ProofStatus,
  ProofStep,
  ProofUndeclaredRead,
  ProofVerification,
  Redacted,
  SettledStatus,
  Unsalted,
  UnsaltedProof,
  UnsignedProof,
} from './proof/types.js';
export { computeIdempotencyDigest, computeInputDigest, sealProof } from './proof/digest.js';
export { proofLeafHash, proofLeafHashes, verifyProofInclusion } from './proof/tree.js';
export type { ProofLeaf } from './proof/tree.js';
export { redactProof } from './proof/redact.js';
export { inclusionPath, merkleRoot, verifyInclusion } from './merkle.js';
export { deriveInputSeed, UNSALTED_SEED } from './input/seed.js';
export { INPUT_TREE_TAG, inputLeafHash, inputLeaves, verifyInputInclusion } from './input/tree.js';
export type { InputLeaf } from './input/tree.js';
export { DISCLOSURE_FORMAT } from './input/disclosure.js';
export { discloseFacts } from './input/disclose.js';
export { verifyFactDisclosure } from './input/verify-disclosure.js';
export type {
  AbsenceProof,
  DisclosedFact,
  DisclosedLeaf,
  FactDisclosure,
  FactDisclosureVerification,
  NeighbourLeaf,
} from './input/disclosure.js';
export type {
  AssertionMethod,
  AssertionStatus,
  FactAssertion,
  TemporalValue,
} from './input/types.js';
export {
  computeAssertionDigest,
  governingAssertion,
  isProvisionalAssertion,
} from './input/assertions.js';
export { validateProofInput } from './input/validate.js';
export { validateTemporalFact } from './input/temporal.js';
export { createSigningKeyPair, signProof } from './proof/sign.js';
export { verifyProof } from './proof/verify.js';
export { ATTESTATION_FORMAT } from './attestation/types.js';
export type { Attestation, AttestationSubject } from './attestation/types.js';
export { createAttestation } from './attestation/sign.js';
export { verifyAttestation } from './attestation/verify.js';
export { validateProof } from './proof/validate.js';
