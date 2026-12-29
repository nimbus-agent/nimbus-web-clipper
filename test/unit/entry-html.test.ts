import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const entries = [
  ["src/popup/popup.ts", "src/popup/popup.html"],
  ["src/options/options.ts", "src/options/options.html"],
] as const;

function queriedIds(source: string): Set<string> {
  return new Set([...source.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]));
}

function htmlIds(source: string): Set<string> {
  return new Set([...source.matchAll(/(?:^|\s)id="([^"]+)"/g)].map((match) => match[1]));
}

describe.each(entries)("%s ↔ %s", (scriptPath, htmlPath) => {
  const script = readFileSync(resolve(ROOT, scriptPath), "utf8");
  const html = readFileSync(resolve(ROOT, htmlPath), "utf8");

  it("contains every literal element id queried by the entry script", () => {
    const queried = queriedIds(script);
    const present = htmlIds(html);
    const missing = [...queried].filter((id) => !present.has(id));

    expect(
      queried.size,
      `${scriptPath} did not expose any literal getElementById lookups; update the guard if the lookup style changed`,
    ).toBeGreaterThan(0);
    expect(missing, `${htmlPath} is missing ids queried by ${scriptPath}`).toEqual([]);
  });
});

it("reports an id removed from the matching HTML", () => {
  const script = 'document.getElementById("queue-count")';
  const html = '<span id="queue-count"></span>';
  const missing = [...queriedIds(script)].filter((id) => !htmlIds(html.replace(' id="queue-count"', "")).has(id));

  expect(missing).toEqual(["queue-count"]);
});

it("does not treat data-id as an id attribute", () => {
  expect(htmlIds('<span data-id="queue-count"></span>')).toEqual(new Set());
});
