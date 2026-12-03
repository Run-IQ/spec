import { readFileSync, writeFileSync } from 'node:fs';

const fixture = new URL('../tests/heavy/fixtures/honest-corpus.jsonl', import.meta.url);
const fromStdin = process.argv.includes('--stdin');
const source = fromStdin ? readFileSync(0, 'utf8') : readFileSync(fixture, 'utf8');

const idOf = (ruleId) => (ruleId.includes(':') ? ruleId.slice(ruleId.indexOf(':') + 1) : ruleId);
const setOf = (ruleId) => (ruleId.includes(':') ? ruleId.slice(0, ruleId.indexOf(':')) : 'local');
const versionsOf = (proof, ruleId) =>
  proof.rules
    .filter((rule) => rule.id === idOf(ruleId) && rule.ruleSet === setOf(ruleId))
    .map((rule) => rule.version);
const oneVersion = (versions, proofNumber, description) => {
  const unique = [...new Set(versions)];
  if (unique.length !== 1) {
    const reason =
      unique.length === 0 ? 'no version is possible' : `versions ${unique.join(', ')} are possible`;
    throw new Error(`proof ${proofNumber}: ${description}: ${reason}`);
  }
  return unique[0];
};

const selectedVersion = (proof, entry, proofNumber) => {
  const selected = entry.selected;
  if (selected === undefined || selected.version !== undefined) return selected;
  const subject = selected.subject ?? entry.subject;
  const versions = (proof.applied ?? [])
    .filter(
      (candidate) =>
        candidate.ruleId === selected.ruleId && candidate.output === (entry.name ?? entry.output),
    )
    .filter((candidate) => subject === undefined || candidate.subject === subject)
    .map((candidate) => candidate.version);
  const possible = versions.length > 0 ? versions : versionsOf(proof, selected.ruleId);
  return {
    version: oneVersion(possible, proofNumber, `selected ${selected.ruleId}`),
    ...selected,
  };
};

const affectedVersion = (proof, exception, affected, proofNumber) => {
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
  const possible =
    relevant.length > 0
      ? relevant.map((entry) => entry.version)
      : decisions.length > 0
        ? decisions.map((entry) => entry.version)
        : versionsOf(proof, affected.ruleId);
  return {
    version: oneVersion(possible, proofNumber, `affected ${affected.ruleId} of ${exception.kind}`),
    ...affected,
  };
};

const lines = source
  .split('\n')
  .filter((line) => line.length > 0)
  .map((line, index) => {
    const proofNumber = index + 1;
    const proof = JSON.parse(line);
    for (const entry of [...(proof.outputs ?? []), ...(proof.items ?? [])]) {
      entry.selected = selectedVersion(proof, entry, proofNumber);
    }
    for (const exception of proof.exceptions ?? []) {
      exception.affected = (exception.affected ?? []).map((affected) =>
        affectedVersion(proof, exception, affected, proofNumber),
      );
    }
    return JSON.stringify(proof);
  });

const result = `${lines.join('\n')}\n`;
if (fromStdin) process.stdout.write(result);
else writeFileSync(fixture, result);
