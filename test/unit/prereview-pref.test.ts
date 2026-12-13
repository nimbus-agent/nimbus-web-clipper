// test/unit/prereview-pref.test.ts
import { afterEach, describe, expect, test } from "vitest";
import {
  isPrereviewHintDismissed,
  setPrereviewHintDismissed,
} from "../../src/background/prereview-pref.ts";
import { installChromeStub } from "./chrome-stub.ts";

afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

describe("prereview-pref", () => {
  test("unset → not dismissed, so the hint shows", async () => {
    installChromeStub();
    expect(await isPrereviewHintDismissed()).toBe(false);
  });

  test("dismissing persists, and so does un-dismissing", async () => {
    installChromeStub();
    await setPrereviewHintDismissed(true);
    expect(await isPrereviewHintDismissed()).toBe(true);
    await setPrereviewHintDismissed(false);
    expect(await isPrereviewHintDismissed()).toBe(false);
  });

  test("a truthy non-boolean stored value falls back to shown", async () => {
    installChromeStub({ storage: { "prereview-hint-dismissed": "yes" } });
    expect(await isPrereviewHintDismissed()).toBe(false);
  });
});
