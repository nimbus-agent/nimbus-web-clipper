// @vitest-environment jsdom
// Which lanes the palette offers once the page resolves, and what choosing one sends.

import { describe, expect, it, vi } from "vitest";
import type { Recognition } from "../../../src/shared/types.ts";
import {
  AMBIGUOUS_ISSUE,
  activeTitle,
  harness,
  hosts,
  ISSUE,
  load,
  NONE,
  PR,
  plantPanel,
  press,
  RESOLVED_PR,
  respond,
  rowTitles,
  sent,
  settle,
  typeFilter,
  UNRECOGNISED,
  usePaletteHooks,
} from "./harness.ts";

usePaletteHooks();

describe("resolve", () => {
  it("swaps 'Looking up this page…' for 'Couldn't connect to Nimbus.' on a rejected resolve", async () => {
    let reject: (e: Error) => void = () => undefined;
    harness.sendMessage.mockImplementation(
      () =>
        new Promise((_resolve, rej) => {
          reject = rej;
        }),
    );
    (await load())({ recognition: PR });
    expect(rowTitles()[0]).toBe("Looking up this page…");
    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "resolve",
      pageUrl: window.location.href,
      title: document.title,
    });
    reject(new Error("worker gone"));
    await vi.waitFor(() => {
      expect(rowTitles()[0]).toBe("Couldn't connect to Nimbus.");
    });
    expect(rowTitles()).not.toContain("Looking up this page…");
  });

  it("an unreadable answer is done, with the error header's sentence", async () => {
    respond({ nonsense: true });
    (await load())({ recognition: PR });
    await vi.waitFor(() => {
      expect(rowTitles()[0]).toBe("Couldn't read Nimbus's answer.");
    });
  });

  it("the first lane takes the active row when lanes arrive untouched", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    expect(activeTitle()).toBe("Deploy readiness");
    await settle();
    expect(activeTitle()).toBe("What breaks if it lands");
  });

  it("an open panel's pick on this page lists lanes, not 'Pick the item'", async () => {
    respond(AMBIGUOUS_ISSUE);
    plantPanel({ pinnedUrl: `${window.location.href}#frag`, chosenId: "a" });
    (await load())({ recognition: ISSUE });
    await settle();
    expect(rowTitles()).not.toContain("Pick the item in the panel");
    expect(rowTitles()).toContain("How did we get here");
  });

  const AMBIGUOUS_PR = { ...AMBIGUOUS_ISSUE, recognition: PR };

  it("a panel pinned to the same item at another path lends its pick: lanes, no 'Pick the item'", async () => {
    respond(AMBIGUOUS_PR);
    // The panel opened on the PR's Conversation tab; the palette opens on its
    // Files changed tab — a different URL, the same item.
    plantPanel({
      pinnedUrl: "https://github.com/acme/web/pull/1",
      pinnedRecognition: PR,
      chosenId: "a",
    });
    (await load())({ recognition: PR });
    await settle();
    expect(rowTitles()).not.toContain("Pick the item in the panel");
    expect(rowTitles()).toContain("What breaks if it lands");
  });

  it("a panel pinned to a different item at another path lends no pick", async () => {
    respond(AMBIGUOUS_PR);
    plantPanel({
      pinnedUrl: "https://github.com/acme/web/pull/2",
      pinnedRecognition: { ...PR, ref: "acme/web #2" } as Recognition,
      chosenId: "a",
    });
    (await load())({ recognition: PR });
    await settle();
    expect(rowTitles()).toContain("Pick the item in the panel");
  });

  it("a panel at another path whose resolve has not landed lends no pick", async () => {
    respond(AMBIGUOUS_PR);
    plantPanel({ pinnedUrl: "https://github.com/acme/web/pull/1", chosenId: "a" });
    (await load())({ recognition: PR });
    await settle();
    expect(rowTitles()).toContain("Pick the item in the panel");
  });

  const FILE: Recognition = {
    ok: true,
    product: "github",
    kind: "file",
    label: "GitHub file",
    ref: "acme/web src/a.ts",
    resolveUrl: "https://github.com/acme/web/blob/main/src/a.ts",
  } as Recognition;
  const fileAnswer = (file: unknown): unknown => ({
    kind: "resolve",
    ok: true,
    recognition: FILE,
    outcome: { kind: "not-indexed", fetchable: false },
    file,
  });

  it("a file page whose probe placed the file offers its lanes", async () => {
    respond(fileAnswer({ kind: "found", path: "src/a.ts" }));
    (await load())({ recognition: FILE });
    await settle();
    expect(rowTitles()).toContain("What breaks if this changes");
  });

  it("a file page whose probe missed offers no file lane, and says why", async () => {
    respond(fileAnswer({ kind: "miss", reason: "file_not_indexed", repo: "acme/web" }));
    (await load())({ recognition: FILE });
    await settle();
    expect(rowTitles()).not.toContain("What breaks if this changes");
    expect(rowTitles().join(" ")).toContain("this file is not in its index");
  });

  it("a panel pinned elsewhere lends no pick", async () => {
    respond(AMBIGUOUS_ISSUE);
    plantPanel({ pinnedUrl: "https://elsewhere.test/", chosenId: "a" });
    (await load())({ recognition: ISSUE });
    await settle();
    expect(rowTitles()).toContain("Pick the item in the panel");
  });

  it("a resolve landing after close paints nothing", async () => {
    let resolve: (v: unknown) => void = () => undefined;
    harness.sendMessage.mockImplementation(
      () =>
        new Promise((res) => {
          resolve = res;
        }),
    );
    const fn = await load();
    fn({ recognition: PR });
    fn({ recognition: PR });
    resolve(RESOLVED_PR);
    await new Promise((r) => setTimeout(r, 0));
    expect(hosts()).toHaveLength(0);
  });
});

describe("What has my team been doing?", () => {
  const TEAM = "What has my team been doing?";
  const PR_WITH_HUDDLE = { ...RESOLVED_PR, offeredLanes: ["impact", "expert", "huddle"] };
  const UNRECOGNISED_WITH_HUDDLE = { ...UNRECOGNISED, offeredLanes: ["glossary", "huddle"] };

  it("is offered on a recognised page whose gateway serves it", async () => {
    respond(PR_WITH_HUDDLE);
    (await load())({ recognition: PR });
    await settle();
    expect(rowTitles()).toContain(TEAM);
  });

  it("is offered on a page no recogniser knows", async () => {
    respond(UNRECOGNISED_WITH_HUDDLE);
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).toContain(TEAM);
  });

  it("is not offered when the gateway does not serve it", async () => {
    respond(RESOLVED_PR);
    (await load())({ recognition: PR });
    await settle();
    expect(rowTitles()).not.toContain(TEAM);
  });

  it("is not offered when the roster could not be read", async () => {
    respond(UNRECOGNISED);
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).not.toContain(TEAM);
  });

  it("choosing it sends the huddle lane intent", async () => {
    respond(UNRECOGNISED_WITH_HUDDLE);
    (await load())({ recognition: NONE });
    await settle();
    typeFilter("team");
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({
      kind: "palette-intent",
      intent: { kind: "lane", lane: "huddle" },
    });
  });
});

describe("How are my services doing?", () => {
  const SERVICES = "How are my services doing?";
  const WITH_BOTH = { ...UNRECOGNISED, offeredLanes: ["glossary", "huddle", "excellence"] };

  it("is offered after the team row when the gateway serves both", async () => {
    respond(WITH_BOTH);
    (await load())({ recognition: NONE });
    await settle();
    const titles = rowTitles();
    expect(titles).toContain(SERVICES);
    expect(titles.indexOf(SERVICES)).toBe(titles.indexOf("What has my team been doing?") + 1);
  });

  it("is not offered when the roster omits it", async () => {
    respond({ ...UNRECOGNISED, offeredLanes: ["glossary", "huddle"] });
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).not.toContain(SERVICES);
  });

  it("is not offered when the roster could not be read (no offeredLanes)", async () => {
    respond({ ...UNRECOGNISED });
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).not.toContain(SERVICES);
  });

  it("choosing it sends the excellence lane intent", async () => {
    respond({ ...UNRECOGNISED, offeredLanes: ["glossary", "excellence"] });
    (await load())({ recognition: NONE });
    await settle();
    typeFilter("services");
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({
      kind: "palette-intent",
      intent: { kind: "lane", lane: "excellence" },
    });
  });
});

describe("Is this resource still used?", () => {
  const TITLE = "Is this resource still used?";
  const OFFERING = { ...UNRECOGNISED, offeredLanes: ["glossary", "janitor"] };

  function withSelection(text: string): void {
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => text,
      rangeCount: 0,
      removeAllRanges: () => undefined,
      addRange: () => undefined,
    } as unknown as Selection);
  }

  it("is offered for a selected resource id when the gateway serves it", async () => {
    withSelection("arn:aws:s3:::legacy");
    respond(OFFERING);
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).toContain(TITLE);
  });

  it("is not offered with nothing selected", async () => {
    withSelection("");
    respond(OFFERING);
    (await load())({ recognition: NONE });
    await settle();
    expect(rowTitles()).not.toContain(TITLE);
  });

  it("choosing it sends the selection as a still-used intent", async () => {
    withSelection("arn:aws:s3:::legacy");
    respond(OFFERING);
    (await load())({ recognition: NONE });
    await settle();
    typeFilter("still used");
    press("Enter");
    await vi.waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.message).toEqual({
      kind: "palette-intent",
      intent: { kind: "selection", text: "arn:aws:s3:::legacy", intent: "still-used" },
    });
  });
});
