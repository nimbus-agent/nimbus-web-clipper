import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * `CLAUDE.md` records the convention: per-feature design specs live in
 * `docs/superpowers/specs/`, and "plans and review notes are pruned once a feature ships
 * and live on in git history". Pruning is therefore routine — which is exactly why a
 * reference to a pruned file can rot silently. `ROADMAP.md`, `docs/architecture.md` and
 * source comments all cite specs by path, and 19 files were pruned in the change that
 * added this test.
 *
 * The sibling gateway repo has an `audit:doc-refs` gate for the same reason. This is the
 * cheap version: no new script, no new CI wiring — it rides the existing suite.
 */

/**
 * Deliberately-dangling references: a path cited to say the document is GONE.
 *
 * Empty today. Its one entry was the old `ROADMAP.md`'s citation of the
 * browser-gateway-client design spec, made to say that spec had been pruned; the
 * roadmap rewrite of 2026-11-30 dropped the citation, and the new roadmap cites no
 * spec path at all.
 *
 * Add to this list only when the SURROUNDING PROSE tells the reader the file is gone.
 * A reference that merely happens to be broken belongs in the failure list, not here.
 */
const INTENTIONALLY_PRUNED = new Set<string>([]);

/** Every Markdown page under `docs/`, the pages in its folders (`docs/architecture/`) included. */
function docsPages(): string[] {
  const docsDir = resolve(ROOT, "docs");
  return readdirSync(docsDir, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".md"))
    .map((entry) => join(docsDir, entry));
}

/** Every TypeScript file under one top-level folder. */
function tsFiles(folder: string): string[] {
  const dir = resolve(ROOT, folder);
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".ts"))
    .map((entry) => join(dir, entry));
}

/** Files that cite specs: the roadmap, the architecture reference, and source comments. */
function filesThatCiteSpecs(): string[] {
  const out: string[] = [resolve(ROOT, "ROADMAP.md")];
  out.push(...docsPages());
  out.push(...tsFiles("src"));
  return out.filter((f) => existsSync(f));
}

const SPEC_REF = /docs\/superpowers\/[a-z]+\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md/g;

describe("references to docs/superpowers resolve", () => {
  test("every cited spec exists, unless it is a documented pruned-doc citation", () => {
    const broken: string[] = [];
    for (const file of filesThatCiteSpecs()) {
      const src = readFileSync(file, "utf8");
      for (const match of src.matchAll(SPEC_REF)) {
        const ref = match[0];
        if (INTENTIONALLY_PRUNED.has(ref)) continue;
        if (!existsSync(resolve(ROOT, ref))) {
          broken.push(`${file.slice(ROOT.length + 1)} -> ${ref}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  test("the pruned-doc allowlist does not accumulate entries that now resolve", () => {
    // If a listed file comes back, the allowlist entry stops being a statement about
    // history and starts hiding a real reference — so it must be removed.
    const resurrected = [...INTENTIONALLY_PRUNED].filter((ref) => existsSync(resolve(ROOT, ref)));
    expect(resurrected).toEqual([]);
  });

  test("plans are pruned, per the convention CLAUDE.md states", () => {
    // Not a style rule — `docs/superpowers/plans/` being empty is what the convention
    // means in practice, and a stray plan is the signal that a feature shipped without
    // its cleanup.
    const plansDir = resolve(ROOT, "docs/superpowers/plans");
    const leftovers = existsSync(plansDir)
      ? readdirSync(plansDir).filter((f) => f.endsWith(".md"))
      : [];
    expect(leftovers).toEqual([]);
  });
});

/**
 * GitHub's heading slug, close enough for this repo's headings: lower-case, drop
 * everything but letters, digits, spaces and hyphens, then spaces become hyphens
 * (so "Phase 1 — Today's gateway" → "phase-1--todays-gateway"). Repeated slugs get
 * GitHub's "-1", "-2" suffixes.
 */
function headingSlugs(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const slugs = new Set<string>();
  for (const line of markdown.split("\n")) {
    const m = /^#{1,6} (.+)$/.exec(line);
    if (m === null) continue;
    const base = (m[1] ?? "")
      .toLowerCase()
      .replaceAll(/[^a-z0-9 _-]/g, "")
      .replaceAll(" ", "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    slugs.add(n === 0 ? base : `${base}-${n}`);
  }
  return slugs;
}

/** The roadmap is linked into by anchor from several docs, and links into itself. */
function filesThatLinkIntoTheRoadmap(): string[] {
  const out = ["README.md", "CONTRIBUTING.md", "CLAUDE.md"].map((f) => resolve(ROOT, f));
  out.push(...docsPages());
  return out.filter((f) => existsSync(f));
}

describe("links into ROADMAP.md resolve", () => {
  test("every ROADMAP.md#anchor, and every #anchor inside the roadmap, names a real heading", () => {
    const roadmap = readFileSync(resolve(ROOT, "ROADMAP.md"), "utf8");
    const slugs = headingSlugs(roadmap);
    const broken: string[] = [];
    for (const file of filesThatLinkIntoTheRoadmap()) {
      // Capture the WHOLE fragment, up to whatever ends the link, so a valid prefix
      // with trailing text (`#upstream-asks_missing`) or a capital is checked, not
      // silently truncated to the part that happens to resolve.
      for (const m of readFileSync(file, "utf8").matchAll(/ROADMAP\.md#([^)\s"'`>]+)/g)) {
        if (!slugs.has(m[1] ?? "")) broken.push(`${file.slice(ROOT.length + 1)} -> #${m[1]}`);
      }
    }
    for (const m of roadmap.matchAll(/\]\(#([^)\s]+)\)/g)) {
      if (!slugs.has(m[1] ?? "")) broken.push(`ROADMAP.md -> #${m[1]}`);
    }
    expect(broken).toEqual([]);
  });
});

describe("the documents stay connected", () => {
  test("every relative link names a real file, and its #anchor a real heading", () => {
    const broken: string[] = [];
    const rootPages = readdirSync(ROOT).filter((entry) => entry.endsWith(".md"));
    for (const page of [...rootPages.map((entry) => join(ROOT, entry)), ...docsPages()]) {
      for (const m of readFileSync(page, "utf8").matchAll(/\]\(([^)\s#]*)(?:#([^)\s]+))?\)/g)) {
        const [link, path = "", anchor] = m;
        if (/^[a-z]+:/.test(path)) continue;
        const target = path === "" ? page : resolve(dirname(page), path);
        const ok =
          existsSync(target) &&
          (anchor === undefined || headingSlugs(readFileSync(target, "utf8")).has(anchor));
        if (!ok) broken.push(`${page.slice(ROOT.length + 1)} -> ${link}`);
      }
    }
    expect(broken).toEqual([]);
  });

  test("every docs/….md path a code comment cites exists", () => {
    // Specs are the exception, and the first block above checks those.
    const missing: string[] = [];
    for (const file of ["src", "test", "scripts"].flatMap(tsFiles)) {
      for (const [path] of readFileSync(file, "utf8").matchAll(
        /\bdocs\/(?!superpowers\/)[\w/-]+\.md\b/g,
      )) {
        if (!existsSync(resolve(ROOT, path)))
          missing.push(`${file.slice(ROOT.length + 1)} -> ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("code comments do not cite roadmap item numbers", () => {
  test("no `roadmap <number>` or `Roadmap Phase <number>` in src/ or test/", () => {
    // The roadmap holds only unbuilt work and was renumbered on 2026-11-30 (its
    // "1.1" is now a different feature from the old "1.1"), so a number cited
    // from code goes stale silently. Cite architecture.md for shipped work.
    const offenders: string[] = [];
    for (const file of [...tsFiles("src"), ...tsFiles("test")]) {
      if (file.endsWith("doc-references.test.ts")) continue;
      for (const m of readFileSync(file, "utf8").matchAll(/roadmap(?: phase)? \d/gi)) {
        offenders.push(`${file.slice(ROOT.length + 1)}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
