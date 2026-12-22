// The stored brief run and one-tick settle the service worker's brief suites share.

export async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

export function storedRun(
  id: string,
  kind: string,
  now: number,
  extra: { surface?: "panel"; declared?: readonly { url: string; title: string }[] } = {},
): Record<string, unknown> {
  return {
    id,
    question: "q",
    declared: extra.declared ?? [],
    ...(extra.surface === undefined ? {} : { surface: extra.surface }),
    phase: kind === "done" ? { kind, report: REPORT } : { kind },
    expiresAtMs: now + 60_000,
    writtenAtMs: now,
  };
}

export const REPORT = {
  summary: "s",
  findings: [],
  conflicts: [],
  gaps: [],
  synthesis: { model: "m", remote: false },
};
