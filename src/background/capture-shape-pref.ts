// The remembered capture shape: whether "Clip page" saves the readable article
// or the page's whole visible text.
//
// Carries no secret, so the popup reads and writes it directly and the worker
// reads it for the hotkey, context menu, palette and panel — the same
// arrangement preview-pref.ts uses.
import { storageGet, storageSet } from "../browser/storage.ts";
import { type CaptureShape, isCaptureShape } from "../shared/types.ts";

const CAPTURE_SHAPE_KEY = "capture-shape";

/**
 * DEFAULTS TO READABLE, and any stored value that is not one of the two shapes
 * reads as readable — the shape every clip had before this preference existed.
 */
export async function getCaptureShape(): Promise<CaptureShape> {
  const value = await storageGet(CAPTURE_SHAPE_KEY);
  return isCaptureShape(value) ? value : "readable";
}

export async function setCaptureShape(shape: CaptureShape): Promise<void> {
  await storageSet(CAPTURE_SHAPE_KEY, shape);
}
