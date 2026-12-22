// Which hosts are recognised, hosted and self-hosted, and which paths are misses.

import { describe, expect, it, test } from "vitest";
import { recognise } from "../../../src/shared/recognise/index.ts";
import type { ConfiguredOrigin } from "../../../src/shared/types.ts";
import { expectItem, NONE, SELF_HOSTED } from "./expect-item.ts";

describe("built-in SaaS hosts", () => {
  test("GitHub PR", () => {
    expectItem("https://github.com/acme/web/pull/482", NONE, {
      product: "github",
      kind: "pr",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482",
    });
  });
  test("GitHub PR sub-tab is preserved onto the resolveUrl — the gateway trims it", () => {
    expectItem("https://github.com/acme/web/pull/482/files", NONE, {
      product: "github",
      kind: "pr",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482/files",
    });
  });
  test("GitLab MR under a nested group", () => {
    expectItem("https://gitlab.com/acme/team/web/-/merge_requests/7/diffs", NONE, {
      product: "gitlab",
      kind: "pr",
      ref: "acme/team/web !7",
      resolveUrl: "https://gitlab.com/acme/team/web/-/merge_requests/7/diffs",
    });
  });
  test("Bitbucket Cloud PR", () => {
    expectItem("https://bitbucket.org/acme/web/pull-requests/12/diff", NONE, {
      product: "bitbucket",
      kind: "pr",
      ref: "acme/web #12",
      resolveUrl: "https://bitbucket.org/acme/web/pull-requests/12/diff",
    });
  });
  test("Jira Cloud issue on any *.atlassian.net host", () => {
    expectItem("https://acme.atlassian.net/browse/PLAT-91", NONE, {
      product: "jira",
      kind: "issue",
      ref: "PLAT-91",
      resolveUrl: "https://acme.atlassian.net/browse/PLAT-91",
    });
  });
});

describe("self-hosted instances", () => {
  test("Jira behind a /jira prefix keeps the prefix in resolveUrl", () => {
    expectItem("https://corp.example/jira/browse/PLAT-91", SELF_HOSTED, {
      product: "jira",
      kind: "issue",
      ref: "PLAT-91",
      resolveUrl: "https://corp.example/jira/browse/PLAT-91",
    });
  });
  // The matched `ConfiguredOrigin.origin` — path prefix included — must be
  // carried onto `Recognition.origin` verbatim: it is what a service binding
  // is keyed on alongside product/scope (C10 review), and two products can
  // share a host with different prefixes (Jira and Confluence do exactly
  // this), so `origin` must never be re-derived from `resolveUrl`'s bare
  // `new URL(x).origin`, which would drop the prefix and collide the two.
  test("carries the matched ConfiguredOrigin.origin, path prefix included", () => {
    const r = recognise("https://corp.example/jira/browse/PLAT-91", SELF_HOSTED);
    expect(r.ok && r.origin).toBe("https://corp.example/jira");
  });
  test("Jenkins build under nested folders", () => {
    expectItem("https://corp.example/jenkins/job/web/job/deploy/42/console", SELF_HOSTED, {
      product: "jenkins",
      kind: "build",
      ref: "web/deploy #42",
      resolveUrl: "https://corp.example/jenkins/job/web/job/deploy/42/console",
    });
  });
  test("Bitbucket Server PR on a non-default port", () => {
    expectItem(
      "https://stash.corp.example:8443/projects/PLAT/repos/web/pull-requests/9/overview",
      SELF_HOSTED,
      {
        product: "bitbucket",
        kind: "pr",
        ref: "PLAT/web #9",
        resolveUrl:
          "https://stash.corp.example:8443/projects/PLAT/repos/web/pull-requests/9/overview",
      },
    );
  });
  test("a sibling path on a prefixed host is NOT the configured product", () => {
    const r = recognise("https://corp.example/wiki/Home", SELF_HOSTED);
    expect(r).toEqual({ ok: false, reason: "unknown-host" });
  });
});

describe("canonicalisation moved to the gateway", () => {
  test("preserves query parameters, fragment and trailing slash — the gateway strips those", () => {
    expectItem("https://github.com/acme/web/pull/482/?utm_source=slack#note-3", NONE, {
      product: "github",
      kind: "pr",
      ref: "acme/web #482",
      resolveUrl: "https://github.com/acme/web/pull/482/?utm_source=slack#note-3",
    });
  });
  test("is idempotent — recognising a resolveUrl reproduces it exactly", () => {
    const first = recognise("https://github.com/acme/web/pull/482/commits", NONE);
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    const second = recognise(first.resolveUrl, NONE);
    expect(second.ok).toBe(true);
    if (!second.ok) {
      return;
    }
    expect(second.resolveUrl).toBe(first.resolveUrl);
  });
  test("a Jira key is upper-cased, so one issue has one resolveUrl", () => {
    expectItem("https://acme.atlassian.net/browse/plat-91", NONE, {
      product: "jira",
      kind: "issue",
      ref: "PLAT-91",
      resolveUrl: "https://acme.atlassian.net/browse/PLAT-91",
    });
  });
});

describe("misses", () => {
  test("an unconfigured host is unknown-host", () => {
    expect(recognise("https://example.com/acme/web/pull/1", NONE)).toEqual({
      ok: false,
      reason: "unknown-host",
    });
  });
  test("a known host with a non-item path is unrecognised-path", () => {
    expect(recognise("https://github.com/acme/web/issues", NONE)).toEqual({
      ok: false,
      reason: "unrecognised-path",
    });
  });
  test("a PR number that is not a number does not match", () => {
    expect(recognise("https://github.com/acme/web/pull/new", NONE).ok).toBe(false);
  });
  test("a non-http scheme is unknown-host", () => {
    expect(recognise("file:///tmp/x.html", NONE)).toEqual({ ok: false, reason: "unknown-host" });
    expect(recognise("chrome://extensions", NONE)).toEqual({ ok: false, reason: "unknown-host" });
  });
  test("unparseable input is unknown-host, not a throw", () => {
    expect(recognise("not a url", NONE)).toEqual({ ok: false, reason: "unknown-host" });
  });
});
describe("a path that ALMOST matches is a miss, never a guess", () => {
  // Each of these is a real page on the product's own host, one segment away
  // from the shape the matcher wants. A partial match here would send the
  // gateway a `resolveUrl` for an item that does not exist, and the panel would
  // report "not indexed" for a page that was never an item in the first place.
  const cases: ReadonlyArray<readonly [string, string, readonly ConfiguredOrigin[]]> = [
    [
      "GitLab MR with a word where the number goes",
      "https://gitlab.com/a/b/-/merge_requests/new",
      NONE,
    ],
    ["GitLab MR path with no number at all", "https://gitlab.com/a/b/-/merge_requests", NONE],
    [
      "GitLab path whose group is too shallow to split",
      "https://gitlab.com/-/merge_requests/7",
      NONE,
    ],
    [
      "Bitbucket Server repo page, one segment short of a PR",
      "https://stash.corp.example:8443/projects/ACME/repos",
      SELF_HOSTED,
    ],
    [
      "Bitbucket Server commits page, not pull-requests",
      "https://stash.corp.example:8443/projects/ACME/repos/web/commits/abc",
      SELF_HOSTED,
    ],
    [
      "Bitbucket Server PR with a word where the number goes",
      "https://stash.corp.example:8443/projects/ACME/repos/web/pull-requests/new",
      SELF_HOSTED,
    ],
    [
      "Bitbucket Cloud PR with a word where the number goes",
      "https://bitbucket.org/acme/web/pull-requests/new",
      NONE,
    ],
    ["Jenkins /job with no job name after it", "https://corp.example/jenkins/job", SELF_HOSTED],
    ["Jenkins page that names no job at all", "https://corp.example/jenkins/manage", SELF_HOSTED],
    ["Jenkins job page with no build number", "https://corp.example/jenkins/job/web", SELF_HOSTED],
    [
      "GitLab blob naming a ref but no file (a tree listing)",
      "https://gitlab.com/g/p/-/blob/main",
      NONE,
    ],
    [
      "Jenkins lastBuild alias, which is not a build number",
      "https://corp.example/jenkins/job/web/lastBuild",
      SELF_HOSTED,
    ],
    ["GitHub PR path with no number at all", "https://github.com/acme/web/pull", NONE],
    [
      "Jira browse with a key that is not a Jira key",
      "https://acme.atlassian.net/browse/nope",
      NONE,
    ],
  ];

  it.each(cases)("%s", (_name, url, origins) => {
    expect(recognise(url, origins)).toEqual({ ok: false, reason: "unrecognised-path" });
  });
});

describe("an instance root is a home surface on every product", () => {
  // The bare root is the page a user lands on before navigating anywhere, and
  // it is what the ambient cue keys on to say "this instance is connected". A
  // product whose root falls through to `unrecognised-path` shows nothing there.
  it("GitLab's bare root", () => {
    const r = recognise("https://gitlab.com/", NONE);
    expect(r.ok && { product: r.product, kind: r.kind, ref: r.ref }).toEqual({
      product: "gitlab",
      kind: "home",
      ref: "",
    });
  });

  it("a self-hosted Jenkins root, after its path prefix is stripped", () => {
    const r = recognise("https://corp.example/jenkins", SELF_HOSTED);
    expect(r.ok && { product: r.product, kind: r.kind, ref: r.ref }).toEqual({
      product: "jenkins",
      kind: "home",
      ref: "",
    });
  });
});

describe("self-hosted origins stay siloed by product", () => {
  const TWO_ON_ONE_HOST: readonly ConfiguredOrigin[] = [
    { origin: "https://internal.corp/jira", product: "jira" },
    { origin: "https://internal.corp/jenkins", product: "jenkins" },
  ];

  it("resolves each prefix to its own product", () => {
    expectItem("https://internal.corp/jira/browse/ENG-1", TWO_ON_ONE_HOST, {
      product: "jira",
      kind: "issue",
      ref: "ENG-1",
      resolveUrl: "https://internal.corp/jira/browse/ENG-1",
    });
    expectItem("https://internal.corp/jenkins/job/web/482", TWO_ON_ONE_HOST, {
      product: "jenkins",
      kind: "build",
      ref: "web #482",
      resolveUrl: "https://internal.corp/jenkins/job/web/482",
    });
  });

  it("does not run one product's matcher under the other's prefix", () => {
    // A Jenkins-shaped path under the Jira entry must be unrecognised, not a
    // build. `matchOrigin` selects the `/jira` entry (the longer, more specific
    // prefix) and the Jira matcher declines the Jenkins-shaped segments — so the
    // miss must be `unrecognised-path`, not `unknown-host` (which would also
    // pass if the origin had stopped matching at all, the opposite of what this
    // test exists to catch).
    expect(recognise("https://internal.corp/jira/job/web/482", TWO_ON_ONE_HOST)).toEqual({
      ok: false,
      reason: "unrecognised-path",
    });
  });
});
