// Canned research briefs.

/** One source `POST /v1/briefs/{id}/sources` received — the wire body a real
 *  feed sends, so a test asserting on it is asserting on the bytes that left
 *  the extension, not on the extension's own idea of what it sent. */
export interface FedBriefSource {
  readonly url: string;
  readonly title: string;
  readonly body: string;
  readonly capturedAt: number;
  readonly truncated: boolean;
}

/**
 * A minimal done report: one finding citing the first source.
 *
 * Shaped against `isBriefReport` (src/shared/brief-report.ts), not against a
 * looser sketch — that guard is what decides whether a report is accepted, and
 * a fixture missing a field (`citations[].kind`, notably) would make the page
 * render a failure for a reason that has nothing to do with what the e2e is
 * actually testing.
 */
export const BRIEF_REPORT = {
  summary: "Both sources describe the same change.",
  findings: [
    {
      text: "The sources agree on the approach.",
      citations: [{ kind: "source", url: "", title: "Source 1" }],
    },
  ],
  conflicts: [],
  gaps: [],
  synthesis: { remote: false, model: "local-fixture" },
} as const;

/**
 * The done report for a run that asked to also search the index (`useIndex:
 * true` on create) — same shape as {@link BRIEF_REPORT} plus one more finding
 * whose citations are indexed hits, not sources the caller declared.
 *
 * Two different `itemType` values, deliberately: `web_clip` is a type this
 * client's `itemTypeLabel` (`src/brief/brief-view/report.ts`) has always rendered,
 * and `slack_message` is one it has never heard of — connectors ship on the
 * gateway's own schedule, so the label function degrades ANY snake_case type
 * to spaced words rather than special-casing a known list, and this fixture
 * is what an e2e can hold that claim against. Only the `web_clip` citation
 * carries a `clipId`: the wire contract reserves that field for a citation
 * that is also an ingested clip, and a Slack message is not one.
 */
export const INDEX_BRIEF_REPORT = {
  summary: "Both sources describe the same change, and your index adds more.",
  findings: [
    {
      text: "The sources agree on the approach.",
      citations: [{ kind: "source", url: "", title: "Source 1" }],
    },
    {
      text: "Your index has related material on this too.",
      citations: [
        {
          kind: "clip",
          title: "Local-first sync notes",
          url: "https://example.com/notes",
          clipId: "clip_idx_001",
          itemId: "item_idx_001",
          itemType: "web_clip",
        },
        {
          kind: "clip",
          title: "#eng-platform — deploy freeze thread",
          itemId: "item_idx_002",
          itemType: "slack_message",
        },
      ],
    },
  ],
  conflicts: [],
  gaps: [],
  synthesis: { remote: false, model: "local-fixture" },
} as const;
