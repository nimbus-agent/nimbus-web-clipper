// The clock and the run builder the agent-run-store suites share.

export const NOW = 1_800_000_000_000;
// The store's real key format (kind + U+0000 + value + U+0000 + lane, matching
// agent-run-store.ts's own KEY_SEP) — built via String.fromCharCode, never a
// literal control character typed into this source file, which git/editors
// mishandle. Needed by the two "drops a malformed X" tests in store.test.ts: a
// mismatched key would make `getRun` miss the entry regardless of whether the
// validation guard under test is even correct, which would make those tests
// worthless.
const SEP = String.fromCharCode(0);
export const realKey = (kind: string, value: string, lane: string) =>
  `${kind}${SEP}${value}${SEP}${lane}`;
