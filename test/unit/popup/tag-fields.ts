// The popup's tag input and its suggestion chips, as a test reads and types into them.

export function suggestionBox(): HTMLFieldSetElement {
  const el = document.getElementById("tag-suggestions");
  if (!(el instanceof HTMLFieldSetElement)) {
    throw new Error("missing #tag-suggestions");
  }
  return el;
}

export function chipLabels(): string[] {
  return [...suggestionBox().querySelectorAll("button")].map((b) => b.textContent ?? "");
}

export function tagsInput(): HTMLInputElement {
  const el = document.getElementById("tags");
  if (!(el instanceof HTMLInputElement)) {
    throw new Error("missing #tags");
  }
  return el;
}

export function typeTags(value: string): void {
  tagsInput().value = value;
  tagsInput().dispatchEvent(new Event("input", { bubbles: true }));
}
