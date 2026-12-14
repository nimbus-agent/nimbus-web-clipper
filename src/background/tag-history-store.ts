// src/background/tag-history-store.ts
// The tags the user has sent, most recent first, so the popup can offer them
// back. THE WORKER IS THE ONLY WRITER: the write chain is in-memory and
// per-context, so a second writer would not serialise against it. The popup only
// reads (storage seam); Options clears by message.
//
// Carries no secret, and unpair keeps it — it is the user's vocabulary, not the
// gateway's data. Only an explicit clear removes it.
import { storageGet, storageRemove, storageSet } from "../browser/storage.ts";
import { mergeTagHistory, parseTagHistory } from "../shared/tag-history.ts";
import { createWriteChain } from "./keyed-store.ts";

const TAG_HISTORY_KEY = "tag-history";

const chain = createWriteChain();

/** A missing, malformed or unreadable value is an empty history; never throws. */
export async function readTagHistory(): Promise<string[]> {
  try {
    return parseTagHistory(await storageGet(TAG_HISTORY_KEY));
  } catch {
    return [];
  }
}

/** Remember `tags` (valid ones only). No valid tag means no write. */
export function recordTags(tags: readonly string[]): Promise<void> {
  return chain(async () => {
    // Not readTagHistory(): a failed read must abort the write, not overwrite the
    // history with a merge onto nothing.
    const history = parseTagHistory(await storageGet(TAG_HISTORY_KEY));
    const next = mergeTagHistory(history, tags);
    if (next.length === history.length && next.every((t, i) => t === history[i])) {
      return;
    }
    await storageSet(TAG_HISTORY_KEY, { v: 1, tags: next });
  });
}

/** Remove, not set, so it works even when storage is full. */
export function clearTagHistory(): Promise<void> {
  return chain(() => storageRemove(TAG_HISTORY_KEY));
}
