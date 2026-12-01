/** @vitest-environment jsdom */
import { describe, expect, test } from "vitest";
import { renderHuddleFindings } from "../../src/panel/findings/huddle-view.ts";
import type { HuddleFindings, HuddleItem } from "../../src/shared/findings.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

function item(over: Partial<HuddleItem> = {}): HuddleItem {
  return {
    title: "Fix the flaky login test",
    snippet: "Retries the token refresh once",
    service: "github",
    modifiedAt: NOW - 3 * HOUR,
    ...over,
  };
}

function findings(over: Partial<HuddleFindings> = {}): HuddleFindings {
  return {
    kind: "huddle",
    query: { sinceMs: 24 * HOUR },
    contributions: [
      {
        who: "Ada",
        prs: [item()],
        tickets: [],
        incidents: [],
        omitted: { prs: 0, tickets: 0, incidents: 0 },
      },
      {
        who: null,
        prs: [],
        tickets: [item({ title: "PROJ-12 Rotate keys", service: "jira" })],
        incidents: [item({ title: "Checkout 500s", service: "pagerduty" })],
        omitted: { prs: 0, tickets: 0, incidents: 0 },
      },
    ],
    ...over,
  };
}

function headings(group: Element): string[] {
  return [...group.querySelectorAll(".nimbus-findings__group-title")].map(
    (h) => h.textContent ?? "",
  );
}

describe("renderHuddleFindings", () => {
  test("names each teammate, or a paired teammate when the name is unknown", () => {
    const root = renderHuddleFindings(document, findings(), NOW);
    const people = [...root.querySelectorAll(".nimbus-findings__person")].map((p) => p.textContent);
    expect(people).toEqual(["Ada", "A paired teammate"]);
  });

  test("shows only the non-empty groups, in PR, ticket, incident order", () => {
    const root = renderHuddleFindings(document, findings(), NOW);
    const blocks = root.querySelectorAll(".nimbus-findings__contribution");
    expect(blocks).toHaveLength(2);
    const [first, second] = [...blocks];
    expect(first && headings(first)).toEqual(["Pull requests"]);
    expect(second && headings(second)).toEqual(["Tickets", "Incidents"]);
  });

  test("each item shows its title, service, age and snippet", () => {
    const root = renderHuddleFindings(document, findings(), NOW);
    const text = root.querySelector(".nimbus-findings__item")?.textContent ?? "";
    expect(text).toContain("Fix the flaky login test");
    expect(text).toContain("github");
    expect(text).toContain("3 hours ago");
    expect(text).toContain("Retries the token refresh once");
  });

  test("renders no links: the items carry no URL", () => {
    const root = renderHuddleFindings(document, findings(), NOW);
    expect(root.querySelector("a")).toBeNull();
  });

  test("treats markup in a title as text", () => {
    const f = findings({
      contributions: [
        {
          who: "<b>x</b>",
          prs: [item({ title: "<img src=x>" })],
          tickets: [],
          incidents: [],
          omitted: { prs: 0, tickets: 0, incidents: 0 },
        },
      ],
    });
    const root = renderHuddleFindings(document, f, NOW);
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("b")).toBeNull();
    expect(root.textContent).toContain("<img src=x>");
  });

  test("an empty window says so in one line, and renders no gaps", () => {
    const root = renderHuddleFindings(document, findings({ contributions: [] }), NOW);
    expect(root.textContent).toBe("No activity from your team in the last 24 hours.");
    expect(root.querySelector(".nimbus-findings__gaps")).toBeNull();
  });
});

describe("renderHuddleFindings — bounded groups and an honest empty window", () => {
  test("says how many more a group had", () => {
    const f = findings({
      contributions: [
        {
          who: "Ada",
          prs: [item()],
          tickets: [],
          incidents: [],
          omitted: { prs: 7, tickets: 0, incidents: 0 },
        },
      ],
    });
    expect(renderHuddleFindings(document, f, NOW).textContent).toContain("and 7 more");
  });

  // A gap means someone could not be asked ("no paired peers", a peer offline):
  // "No activity from your team" would then be a claim about people nobody asked.
  test("makes no 'no activity' claim when the gateway reported a gap", () => {
    const root = renderHuddleFindings(document, findings({ contributions: [] }), NOW, true);
    expect(root.textContent).not.toContain("No activity");
  });
});
