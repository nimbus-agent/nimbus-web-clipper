// test/unit/incidents-hint-pref.test.ts
import { afterEach, describe, expect, test } from "vitest";
import {
  isIncidentsHintDismissed,
  setIncidentsHintDismissed,
} from "../../src/background/incidents-hint-pref.ts";
import { installChromeStub } from "./chrome-stub.ts";

afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

describe("incidents-hint-pref", () => {
  test("unset → not dismissed, so the hint shows", async () => {
    installChromeStub();
    expect(await isIncidentsHintDismissed()).toBe(false);
  });

  test("dismissing persists, and so does un-dismissing", async () => {
    installChromeStub();
    await setIncidentsHintDismissed(true);
    expect(await isIncidentsHintDismissed()).toBe(true);
    await setIncidentsHintDismissed(false);
    expect(await isIncidentsHintDismissed()).toBe(false);
  });

  test("a truthy non-boolean stored value falls back to shown", async () => {
    installChromeStub({ storage: { "incidents-hint-dismissed": "yes" } });
    expect(await isIncidentsHintDismissed()).toBe(false);
  });
});
