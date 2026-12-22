// What identifies a page: its URL, surface line, sameness, the file surface and the scope key.

import { describe, expect, it, test } from "vitest";
import { hostPermissionPattern, patternMatchesUrl } from "../../../src/shared/origins.ts";
import {
  BUILT_IN_ORIGINS,
  BUILT_IN_SURFACES,
  recognise,
  sameItem,
  surfaceLine,
} from "../../../src/shared/recognise/index.ts";
import { expectItem, NONE, SELF_HOSTED } from "./expect-item.ts";

describe("resolveUrl keeps identity, not canonicalisation", () => {
  const origins = [{ origin: "https://github.com", product: "github" as const }];

  it("preserves the query string — the gateway's ladder strips it, not us", () => {
    const r = recognise("https://github.com/a/b/pull/1?w=1&diff=split", origins);
    expect(r.ok && r.resolveUrl).toBe("https://github.com/a/b/pull/1?w=1&diff=split");
  });

  it("preserves a sub-tab path segment — rung 3 trims it upstream", () => {
    const r = recognise("https://github.com/a/b/pull/1/files", origins);
    expect(r.ok && r.resolveUrl).toBe("https://github.com/a/b/pull/1/files");
    // The header still reads off the matched ref, not the full path.
    expect(r.ok && r.ref).toBe("a/b #1");
  });

  it("still uppercases a Jira key — that is identity, not canonicalisation", () => {
    const jira = [{ origin: "https://acme.atlassian.net", product: "jira" as const }];
    const r = recognise("https://acme.atlassian.net/browse/abc-1?filter=42", jira);
    expect(r.ok && r.resolveUrl).toBe("https://acme.atlassian.net/browse/ABC-1?filter=42");
  });

  it("preserves a configured path prefix on a self-hosted instance", () => {
    const jenkins = [{ origin: "https://corp.example/jenkins", product: "jenkins" as const }];
    const r = recognise("https://corp.example/jenkins/job/build/42/console", jenkins);
    expect(r.ok && r.resolveUrl).toBe("https://corp.example/jenkins/job/build/42/console");
  });

  // Pins the defensive `: url` fallback (recognise.ts) for real: when the raw
  // input string does not literally start with the rebuilt matched prefix — here
  // because `URL` lower-cases the host but the original string is mixed-case —
  // the function returns the caller's own input verbatim rather than fabricating
  // a destination. That also means identity normalisation (the Jira upper-case)
  // is skipped: the returned string is byte-for-byte the input.
  it("falls back to the raw input, skipping Jira normalisation, when the host case doesn't match the rebuilt prefix", () => {
    const r = recognise("https://ACME.atlassian.net/browse/abc-1", NONE);
    expect(r.ok && r.resolveUrl).toBe("https://ACME.atlassian.net/browse/abc-1");
  });
});

describe("surfaceLine", () => {
  test("joins the label and the ref", () => {
    expect(surfaceLine(recognise("https://github.com/acme/web/pull/482", NONE))).toBe(
      "GitHub PR · acme/web #482",
    );
  });
  test("GitLab reads MR, not PR", () => {
    expect(surfaceLine(recognise("https://gitlab.com/acme/web/-/merge_requests/7", NONE))).toBe(
      "GitLab MR · acme/web !7",
    );
  });
  test("an unrecognised page has no surface line", () => {
    expect(surfaceLine({ ok: false, reason: "unknown-host" })).toBeNull();
  });
});

describe("sameItem", () => {
  const gh = (path: string) => recognise(`https://github.com${path}`, NONE);

  it("is true across a PR's sub-tabs", () => {
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web/pull/482/files"))).toBe(true);
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web/pull/482/commits"))).toBe(true);
  });

  it("is true across query strings and fragments", () => {
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web/pull/482?diff=split"))).toBe(true);
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web/pull/482#issuecomment-1"))).toBe(true);
  });

  it("is false for a different number or repo", () => {
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web/pull/517"))).toBe(false);
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/api/pull/482"))).toBe(false);
  });

  it("is false between a recognised and an unrecognised page", () => {
    expect(sameItem(gh("/acme/web/pull/482"), gh("/acme/web"))).toBe(false);
    expect(sameItem(gh("/acme/web"), gh("/acme/web/pull/482"))).toBe(false);
  });

  // Both are "no item here". Their `reason` (unknown-host vs unrecognised-path) is
  // a diagnostic about the URL, not a different item — without this rule, wandering
  // between two unrecognised pages under an open panel would re-notify for no
  // user-visible change.
  it("treats any two unrecognised pages as the same non-item", () => {
    expect(sameItem(gh("/acme/web"), gh("/acme/api"))).toBe(true);
    expect(sameItem(gh("/acme/web"), recognise("https://example.com/x", NONE))).toBe(true);
  });

  // The Jira matcher upper-cases the key, so one issue has one identity however
  // the link was typed (recognise.ts's own reasoning).
  it("ignores Jira issue-key case", () => {
    const a = recognise("https://corp.example/jira/browse/abc-12", SELF_HOSTED);
    const b = recognise("https://corp.example/jira/browse/ABC-12", SELF_HOSTED);
    expect(sameItem(a, b)).toBe(true);
  });

  it("distinguishes two products that resolve the same ref shape", () => {
    const jenkins = recognise("https://corp.example/jenkins/job/web/482", SELF_HOSTED);
    expect(sameItem(gh("/acme/web/pull/482"), jenkins)).toBe(false);
  });
});

describe("BUILT_IN_SURFACES", () => {
  test("every built-in origin has a surface row carrying its host pattern", () => {
    for (const entry of BUILT_IN_ORIGINS) {
      const pattern = hostPermissionPattern(entry.origin);
      const row = BUILT_IN_SURFACES.find((s) => s.product === entry.product);
      expect(row).toBeDefined();
      expect(row?.pattern).toBe(pattern);
    }
  });

  test("Jira Cloud is a subdomain wildcard, since tenant hosts are not enumerable", () => {
    const jira = BUILT_IN_SURFACES.find((s) => s.product === "jira");
    expect(jira?.pattern).toBe("https://*.atlassian.net/*");
  });

  test("every surface pattern matches a real page URL on that product", () => {
    const pages: Record<string, string> = {
      bitbucket: "https://bitbucket.org/acme/web/pull-requests/7",
      circleci: "https://app.circleci.com/pipelines/github/acme/web/482",
      confluence: "https://acme.atlassian.net/wiki/spaces/ENG/pages/22970764/Getting+Started",
      github: "https://github.com/acme/web/pull/482",
      gitlab: "https://gitlab.com/acme/web/-/merge_requests/9",
      jira: "https://acme.atlassian.net/browse/ABC-1",
      linear: "https://linear.app/acme/issue/ENG-123/fix-the-thing",
      montecarlo: "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c",
      pagerduty: "https://acmeco.pagerduty.com/incidents/PT4KHLK",
      sentry: "https://acme.sentry.io/issues/4711/",
    };
    for (const surface of BUILT_IN_SURFACES) {
      const page = pages[surface.product];
      expect(page).toBeDefined();
      expect(patternMatchesUrl(surface.pattern, page ?? "")).toBe(true);
    }
  });
});

describe("dashboard (home) surfaces", () => {
  it("recognises each product's dashboard as kind home", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["https://github.com/", "GitHub dashboard"],
      ["https://gitlab.com/dashboard", "GitLab dashboard"],
      ["https://bitbucket.org/dashboard/overview", "Bitbucket dashboard"],
      ["https://acme.atlassian.net/jira/your-work", "Jira dashboard"],
    ];
    for (const [url, label] of cases) {
      const r = recognise(url, []);
      expect(r.ok, url).toBe(true);
      if (!r.ok) continue;
      expect(r.kind, url).toBe("home");
      expect(r.label, url).toBe(label);
      expect(r.ref, url).toBe("");
    }
  });

  it("recognises a self-hosted Jenkins root under a path prefix", () => {
    const origins = [{ origin: "https://corp.example/jenkins", product: "jenkins" as const }];
    const r = recognise("https://corp.example/jenkins/", origins);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("home");
    expect(r.label).toBe("Jenkins dashboard");
  });

  it("recognises a self-hosted Jira Server dashboard", () => {
    const origins = [{ origin: "https://jira.corp.example", product: "jira" as const }];
    const r = recognise("https://jira.corp.example/secure/Dashboard.jspa", origins);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("home");
  });

  it("does not claim near-miss paths as home", () => {
    // Each of these is one segment away from a dashboard and must stay
    // unrecognised rather than becoming a lane-bearing page.
    const misses: readonly string[] = [
      "https://github.com/acme",
      "https://gitlab.com/dashboard-extra",
      "https://bitbucket.org/dashboards",
      "https://acme.atlassian.net/jira/your-work/extra",
      "https://acme.atlassian.net/browse",
    ];
    for (const url of misses) {
      expect(recognise(url, []).ok, url).toBe(false);
    }
  });

  it("still recognises item pages, which win over the home branch", () => {
    const r = recognise("https://github.com/acme/web/pull/482", []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("pr");
    expect(r.ref).toBe("acme/web #482");
  });

  it("treats two self-hosted instances of one product as the same home", () => {
    // Deliberate: `service` is a flat connector id, so `{service:"jenkins"}`
    // spans BOTH instances and there is exactly one answer. Splitting these
    // would store one answer twice and double the agent runs.
    const origins = [
      { origin: "https://jenkins.dev.local", product: "jenkins" as const },
      { origin: "https://jenkins.prod.local", product: "jenkins" as const },
    ];
    const dev = recognise("https://jenkins.dev.local/", origins);
    const prod = recognise("https://jenkins.prod.local/", origins);
    expect(sameItem(dev, prod)).toBe(true);
    // But `sameItem`'s equality is NOT the binding identity: `origin` must
    // still tell the two instances apart, or a service binding keyed on
    // `(product, scope)` alone would answer one instance's page with a
    // verdict computed for the other. See `Recognition.origin`.
    expect(dev.ok && dev.origin).toBe("https://jenkins.dev.local");
    expect(prod.ok && prod.origin).toBe("https://jenkins.prod.local");
  });

  it("renders a home surface line as the label alone", () => {
    const r = recognise("https://github.com/", []);
    expect(surfaceLine(r)).toBe("GitHub dashboard");
  });
});

/**
 * A source file on the three forges.
 *
 * The coordinate is carried, never re-derived: the forges spell the same thing three ways
 * (`/blob/`, `/-/blob/`, `/src/`), and `refAndPath` stays JOINED because a branch name may
 * contain slashes and only the side holding the file list can split it.
 */
describe("the file surface", () => {
  test("the three forges' file URLs are recognised", () => {
    expectItem("https://github.com/acme/web/blob/main/src/foo.ts", NONE, {
      product: "github",
      kind: "file",
      ref: "acme/web foo.ts",
      resolveUrl: "https://github.com/acme/web/blob/main/src/foo.ts",
    });
    expectItem("https://gitlab.com/g/p/-/blob/main/src/foo.ts", NONE, {
      product: "gitlab",
      kind: "file",
      ref: "g/p foo.ts",
      resolveUrl: "https://gitlab.com/g/p/-/blob/main/src/foo.ts",
    });
    expectItem("https://bitbucket.org/acme/web/src/main/src/foo.ts", NONE, {
      product: "bitbucket",
      kind: "file",
      ref: "acme/web foo.ts",
      resolveUrl: "https://bitbucket.org/acme/web/src/main/src/foo.ts",
    });
  });

  test("a ref with slashes is carried whole, never split by the client", () => {
    for (const [url, refAndPath] of [
      ["https://github.com/acme/web/blob/feat/auth-v2/src/foo.ts", "feat/auth-v2/src/foo.ts"],
      ["https://github.com/acme/web/blob/v1.0.0-rc.1/src/foo.ts", "v1.0.0-rc.1/src/foo.ts"],
      ["https://github.com/acme/web/blob/a1b2c3d4/src/foo.ts", "a1b2c3d4/src/foo.ts"],
    ] as const) {
      const r = recognise(url, NONE);
      expect(r.ok, url).toBe(true);
      if (!r.ok) continue;
      expect(r.kind).toBe("file");
      // The full remainder reaches the gateway; only the display ref is shortened.
      expect(r.resolveUrl).toContain(refAndPath);
    }
  });

  test("GitLab projects nest under any number of groups", () => {
    expectItem("https://gitlab.com/group/sub/team/proj/-/blob/main/src/app.ts", NONE, {
      product: "gitlab",
      kind: "file",
      ref: "group/sub/team/proj app.ts",
      resolveUrl: "https://gitlab.com/group/sub/team/proj/-/blob/main/src/app.ts",
    });
  });

  test("near misses are not files", () => {
    for (const url of [
      "https://github.com/acme/web/tree/main/src", // a directory listing
      "https://github.com/acme/web/blob/main", // a ref with no path
      "https://github.com/acme/web/blob", // no ref at all
      "https://gitlab.com/g/p/-/tree/main/src", // GitLab's directory listing
      "https://bitbucket.org/acme/web/src/main", // Bitbucket ref with no path
    ]) {
      const r = recognise(url, NONE);
      if (r.ok) {
        expect(r.kind, url).not.toBe("file");
      }
    }
  });

  test("a PR files-changed tab is a pr, not a file", () => {
    // `/pull/482/files` contains the word `files` and must never reach the file arm:
    // it is a pull request, and the PR lanes own it.
    const r = recognise("https://github.com/acme/web/pull/482/files", NONE);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kind).toBe("pr");
  });
});

describe("a file page carries its forge coordinate into the Recognition", () => {
  it.each([
    ["https://github.com/acme/web/blob/main/src/index.ts", "acme/web", "main/src/index.ts"],
    [
      "https://gitlab.com/group/sub/proj/-/blob/feat/x/src/a.ts",
      "group/sub/proj",
      "feat/x/src/a.ts",
    ],
    ["https://bitbucket.org/acme/web/src/main/src/a.ts", "acme/web", "main/src/a.ts"],
  ])("%s", (url, repo, refAndPath) => {
    const r = recognise(url, []);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.kind).toBe("file");
    // The Match already carried this; the Recognition dropped it, which is the bug.
    expect(r.forgeFile).toEqual({ repo, refAndPath });
  });
});

describe("scope — the repo-level binding key (C10)", () => {
  const origins = [
    { origin: "https://github.com", product: "github" },
    { origin: "https://gitlab.com", product: "gitlab" },
    { origin: "https://bitbucket.org", product: "bitbucket" },
    { origin: "https://app.circleci.com", product: "circleci" },
    { origin: "https://ci.corp.example", product: "jenkins" },
  ] as const;

  const scopeOf = (url: string): string | undefined => {
    const r = recognise(url, origins);
    return r.ok ? r.scope : undefined;
  };

  test("github pr carries owner/repo", () => {
    expect(scopeOf("https://github.com/acme/web/pull/482")).toBe("acme/web");
  });
  test("gitlab mr carries the nested project path", () => {
    expect(scopeOf("https://gitlab.com/acme/team/web/-/merge_requests/7")).toBe("acme/team/web");
  });
  test("bitbucket cloud pr carries workspace/repo", () => {
    expect(scopeOf("https://bitbucket.org/acme/web/pull-requests/12")).toBe("acme/web");
  });
  test("bitbucket server pr carries KEY/slug", () => {
    expect(scopeOf("https://bitbucket.org/projects/ACME/repos/web/pull-requests/12")).toBe(
      "ACME/web",
    );
  });
  test("circleci build carries org/repo", () => {
    expect(scopeOf("https://app.circleci.com/pipelines/github/acme/web/99")).toBe("acme/web");
  });
  test("jenkins build carries the JOB PATH, which is not a forge repo", () => {
    expect(scopeOf("https://ci.corp.example/job/platform/job/web/41")).toBe("platform/web");
  });
  test("a home surface carries no scope at all", () => {
    expect(scopeOf("https://github.com/")).toBeUndefined();
  });
  test("a file surface carries no scope — it is not a deploy surface", () => {
    expect(scopeOf("https://github.com/acme/web/blob/main/src/a.ts")).toBeUndefined();
  });
});
