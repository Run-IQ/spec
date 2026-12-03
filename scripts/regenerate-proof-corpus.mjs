import { readFileSync, writeFileSync } from 'node:fs';

const fixture = new URL('../tests/heavy/fixtures/honest-corpus.jsonl', import.meta.url);
const source = process.argv.includes('--stdin')
  ? readFileSync(0, 'utf8')
  : readFileSync(fixture, 'utf8');

const idOf = (ruleId) => (ruleId.includes(':') ? ruleId.slice(ruleId.indexOf(':') + 1) : ruleId);
const setOf = (ruleId) => (ruleId.includes(':') ? ruleId.slice(0, ruleId.indexOf(':')) : 'local');
const versionsOf = (proof, ruleId) =>
  proof.rules
    .filter((rule) => rule.id === idOf(ruleId) && rule.ruleSet === setOf(ruleId))
    .map((rule) => rule.version);
const oneVersion = (versions, fallback = 1) =>
  [...new Set(versions)].length === 1 ? versions[0] : fallback;

const selectedVersion = (proof, output) => {
  const selected = output.selected;
  if (selected === undefined || selected.version !== undefined) return selected;
  const versions = (proof.applied ?? [])
    .filter((entry) => entry.ruleId === selected.ruleId && entry.output === output.name)
    .map((entry) => entry.version);
  return {
    version: oneVersion(versions, oneVersion(versionsOf(proof, selected.ruleId))),
    ...selected,
  };
};

const affectedVersion = (proof, exception, affected) => {
  if (affected.version !== undefined) return affected;
  const decisions = [...(proof.applied ?? []), ...(proof.skipped ?? []), ...(proof.pending ?? [])]
    .filter((entry) => entry.ruleId === affected.ruleId)
    .filter((entry) => affected.subject === undefined || entry.subject === affected.subject);
  const relevant =
    exception.kind === 'inhibit'
      ? decisions.filter((entry) => entry.reason === 'INHIBITED')
      : exception.kind === 'shortCircuit'
        ? decisions.filter((entry) => entry.reason === 'SHORT_CIRCUITED')
        : decisions.filter((entry) => entry.model !== undefined || entry.reason === 'DOMINATED');
  return {
    version: oneVersion(
      relevant.map((entry) => entry.version),
      oneVersion(
        decisions.map((entry) => entry.version),
        oneVersion(versionsOf(proof, affected.ruleId)),
      ),
    ),
    ...affected,
  };
};

const lines = source
  .split('\n')
  .filter((line) => line.length > 0)
  .map((line) => {
    const proof = JSON.parse(line);
    for (const output of proof.outputs ?? []) {
      output.selected = selectedVersion(proof, output);
    }
    for (const exception of proof.exceptions ?? []) {
      exception.affected = (exception.affected ?? []).map((affected) =>
        affectedVersion(proof, exception, affected),
      );
    }
    return JSON.stringify(proof);
  });

writeFileSync(fixture, `${lines.join('\n')}\n`);
