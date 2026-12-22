// @vitest-environment jsdom
// The page the panel is pinned to, and which lanes it offers where.

import { describe, expect, it } from "vitest";
import { AGENT_LANES, SURFACE_KINDS, scopeForLane } from "../../../src/shared/types.ts";
import { flush, harness, headerText, mountPanelWithResolve, usePanelHooks } from "./harness.ts";

usePanelHooks();

describe("the panel pins the page it was opened on", () => {
  const RESOLVED = {
    kind: "resolve",
    ok: true,
    recognition: {
      ok: true,
      product: "github",
      kind: "pr",
      label: "GitHub PR",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482",
    },
    outcome: {
      kind: "found",
      matchKind: "exact",
      item: {
        id: "it-1",
        service: "github",
        type: "pr",
        title: "Add retry budget",
        url: "https://github.com/acme/web/pull/482",
        modifiedAt: Date.now(),
      },
    },
  };

  it("sends the pinned url after a client-side navigation, not the live one", async () => {
    window.history.pushState({}, "", "/acme/web/pull/482");
    const pinned = window.location.href;
    const root = await mountPanelWithResolve(RESOLVED);

    window.history.pushState({}, "", "/acme/web/pull/517");
    expect(window.location.href).not.toBe(pinned);

    const lane = root.querySelector<HTMLDetailsElement>('[data-lane="impact"]');
    expect(lane).not.toBeNull();
    if (lane !== null) {
      lane.open = true;
    }
    lane?.dispatchEvent(new Event("toggle"));
    await flush();

    expect(harness.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "agent-run", lane: "impact", pageUrl: pinned }),
    );
  });
});

describe("lanes appear only where they can answer", () => {
  function resolved(product: string, kind: string, ref: string): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product,
        kind,
        label: `${product} ${kind}`,
        ref,
        resolveUrl: "https://example.test/x",
      },
      outcome: {
        kind: "found",
        matchKind: "exact",
        item: {
          id: "it-1",
          service: product,
          type: kind,
          title: "An indexed item",
          url: "https://example.test/x",
          modifiedAt: Date.now(),
        },
      },
      // `headerFrom` reads `outcome` only off a NON-file recognition — a `file`
      // one branches on `file` instead (see its own doc comment), so a file-kind
      // caller must carry this for `pageSubject` to see a hit at all. Harmless on
      // every other kind, which never looks at this field.
      ...(kind === "file" ? { file: { kind: "found" as const, path: ref } } : {}),
    };
  }

  it("offers both lanes on a resolved pull request", async () => {
    const root = await mountPanelWithResolve(resolved("github", "pr", "acme/web #482"));
    expect(root.querySelector('[data-lane="impact"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).not.toBeNull();
  });

  // Before LANE_SURFACES every lane appeared here too, and expanding `impact`
  // handed the issue URL to agents.impact as its `fileOrPrUrl`. `impact` is still
  // withheld for exactly that reason — its non-PR arm answers about a FILE — while
  // the three item lanes now answer about the issue itself, through `itemUrl`.
  it("keeps impact off a resolved Jira issue, and offers the three item lanes", async () => {
    const root = await mountPanelWithResolve(resolved("jira", "issue", "ABC-12"));
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="why"]')).not.toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).not.toBeNull();
    // The Related lane is unaffected — it works in every header state.
    expect(root.querySelector('[data-lane="related"]')).not.toBeNull();
  });

  function laneTitles(root: ParentNode): Record<string, string> {
    const titles: Record<string, string> = {};
    for (const lane of root.querySelectorAll<HTMLDetailsElement>("details[data-lane]")) {
      const id = lane.dataset["lane"];
      if (id !== undefined) {
        titles[id] = lane.querySelector("summary")?.textContent?.trim() ?? "";
      }
    }
    return titles;
  }

  // The copy `LANE_TITLES` ships was written for a pull request, where it is
  // right. "Why does this change exist" over a Jira issue is a different claim:
  // an issue is not a change.
  it("titles the item lanes for the item, not for a change under review", async () => {
    const root = await mountPanelWithResolve(resolved("jira", "issue", "ABC-12"));
    const titles = laneTitles(root);
    expect(titles["why"]).toBe("How did we get here");
    expect(titles["expert"]).toBe("Who should I talk to");
    expect(titles["ownership"]).toBe("Who owns this");
  });

  // The assertion that matters more: the override is an EXCEPTION table, so a
  // surface it does not name must render the shipped copy byte-for-byte.
  it("leaves the pull-request titles exactly as they shipped", async () => {
    const root = await mountPanelWithResolve(resolved("github", "pr", "acme/web #482"));
    const titles = laneTitles(root);
    expect(titles["impact"]).toBe("What breaks if it lands");
    expect(titles["expert"]).toBe("Who should review it");
    expect(titles["why"]).toBe("Why does this change exist");
  });

  // The two tables are deliberately separate — `LANE_RULES` says where a lane
  // belongs, `SURFACE_LANE_TITLES` says what it is called there — and nothing
  // joins them, so `incident` could be deleted from the title table and every
  // test above would still pass: they name `issue` and `pr` by hand. This one
  // derives the pairs from `LANE_RULES` instead. The rule it pins: an item-scope
  // lane on any surface that is NOT a pull request must have an override, because
  // the copy it would otherwise fall through to was written for a change under
  // review and is false about anything else. Keeping the tables separate is the
  // point; leaving them unchecked was not.
  const ITEM_TITLES: Readonly<Record<string, string>> = {
    why: "How did we get here",
    expert: "Who should I talk to",
    ownership: "Who owns this",
    // Incident-only, so `LANE_TITLES` holds it directly — no surface override.
    oncall: "Who’s on call and what changed",
  };
  // One product per item surface, so the pair can actually be mounted. A new
  // item surface with no entry here throws rather than silently mounting under
  // some other product's recognition.
  const PRODUCT_FOR_KIND: Readonly<Record<string, string>> = {
    issue: "jira",
    incident: "pagerduty",
  };

  const itemTitlePairs = SURFACE_KINDS.flatMap((kind) =>
    AGENT_LANES.filter((lane) => scopeForLane(lane, kind) === "item" && kind !== "pr").map(
      (lane) => ({ lane, kind }),
    ),
  );

  // A guard on the derivation itself: an empty list would make every case below
  // vacuously green, and `it.each([])` is not an error.
  it("derives at least one item-scope pair off a pull request", () => {
    expect(itemTitlePairs.length).toBeGreaterThan(0);
  });

  // One `it` per pair, not one loop inside one `it`: each case mounts the panel,
  // and the mount is torn down per test.
  it.each(itemTitlePairs)("titles $lane for the item on $kind", async ({ lane, kind }) => {
    const product = PRODUCT_FOR_KIND[kind];
    if (product === undefined) {
      throw new Error(`add a product for the new item surface "${kind}"`);
    }
    const root = await mountPanelWithResolve(resolved(product, kind, "REF-1"));
    expect(laneTitles(root)[lane]).toBe(ITEM_TITLES[lane]);
  });

  // The `file` scope's own copy table — a second, disjoint object from
  // `ITEM_TITLES` on purpose: `SURFACE_LANE_TITLES.file` is its own object in
  // `panel-in-page.ts` (a file and an issue are not the same kind of thing even
  // though `ownership`'s wording happens to coincide), so its test double must
  // not collapse the two and hide a drift between them.
  const FILE_TITLES: Readonly<Record<string, string>> = {
    impact: "What breaks if this changes",
    expert: "Who knows this file",
    ownership: "Who owns this",
  };

  // Derived exactly like `itemTitlePairs` above, filtered on the `file` scope
  // instead of `item` — the same mechanism, pointed at the surface `LANE_RULES`
  // gained in this task rather than a hand-picked lane list that could drift
  // from the table it is meant to check.
  const fileTitlePairs = SURFACE_KINDS.flatMap((kind) =>
    AGENT_LANES.filter((lane) => scopeForLane(lane, kind) === "file").map((lane) => ({
      lane,
      kind,
    })),
  );

  // Same guard as `itemTitlePairs`: an empty derivation would make the
  // `it.each` below vacuously pass if `file` ever lost every lane.
  it("derives at least one file-scope pair", () => {
    expect(fileTitlePairs.length).toBeGreaterThan(0);
  });

  // Renders through the real panel path exactly as the item-title case does —
  // `resolved()` is generic over `kind`, so a `file` recognition mounts the
  // same way a `pr` or `issue` one does. Unlike the item case, though, the
  // header this produces is `file`, not `resolved`: `pageSubject` gates a file
  // page's lanes on the PROBE (`resolved()`'s synthetic `file: {kind:"found"}`
  // above), not on the outcome — `outcome.item`/`type` here are placeholders
  // `headerFrom` never reads for a `file` recognition. This is what pins the
  // three titles character-exact: a mistyped or dropped entry in
  // `SURFACE_LANE_TITLES.file` fails this, not a constant compared to itself.
  it.each(fileTitlePairs)("titles $lane for a file on $kind", async ({ lane, kind }) => {
    const root = await mountPanelWithResolve(
      resolved("github", kind, "acme/web main/src/index.ts"),
    );
    expect(laneTitles(root)[lane]).toBe(FILE_TITLES[lane]);
  });

  it("offers no agent lane on a resolved Jenkins build", async () => {
    const root = await mountPanelWithResolve(resolved("jenkins", "build", "web #482"));
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
  });

  // `pageSubject` gates a file page's lanes on the PROBE, not on the header —
  // the header renders identically on a hit, a miss, and a gateway too old for
  // the route (see `laneContextFrom` in lane-input.ts). These two pin the two
  // ways the gate must stay CLOSED even though the header still says "file".
  function fileResolve(product: string, ref: string, file: unknown): unknown {
    return {
      kind: "resolve",
      ok: true,
      recognition: {
        ok: true,
        product,
        kind: "file",
        label: `${product} file`,
        ref,
        resolveUrl: "https://example.test/x",
      },
      outcome: { kind: "not-indexed", fetchable: false },
      file,
    };
  }

  it("offers no agent lane on a file miss", async () => {
    const root = await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "file_not_indexed",
        repo: "acme/web",
      }),
    );
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).toBeNull();
  });

  it("offers no agent lane on a file page an older gateway can't place", async () => {
    const root = await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", { kind: "unsupported" }),
    );
    expect(root.querySelector('[data-lane="impact"]')).toBeNull();
    expect(root.querySelector('[data-lane="expert"]')).toBeNull();
    expect(root.querySelector('[data-lane="ownership"]')).toBeNull();
  });

  // Each miss reason names its own fix: one says the repo is untracked, the
  // other that the file is unindexed — never one generic "not indexed".
  it("names the untracked repository when the gateway has no checkout of it", async () => {
    await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "remote_not_tracked",
        repo: "acme/web",
      }),
    );
    expect(headerText()).toContain(
      "Nimbus has no local checkout of `acme/web`, so it cannot answer about its files.",
    );
    expect(headerText()).not.toContain("this file is not in its index");
  });

  it("names the unindexed file when the checkout exists", async () => {
    await mountPanelWithResolve(
      fileResolve("github", "acme/web main/src/index.ts", {
        kind: "miss",
        reason: "file_not_indexed",
        repo: "acme/web",
      }),
    );
    expect(headerText()).toContain(
      "Nimbus has a checkout of `acme/web`, but this file is not in its index.",
    );
    expect(headerText()).not.toContain("no local checkout");
  });
});
