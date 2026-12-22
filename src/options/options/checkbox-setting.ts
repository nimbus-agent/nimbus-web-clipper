// A settings checkbox over one stored yes/no preference.

export interface CheckboxSetting {
  readonly id: string;
  /** Paints the box from storage; a failed read paints `unreadable`. */
  readonly refresh: () => Promise<void>;
  /** Stores the box's state; a rejected write repaints the stored one. */
  readonly change: () => Promise<void>;
}

/**
 * `unreadable` is what the box shows when the preference cannot be read, and
 * must match the preference's own fail-safe.
 *
 * Neither method rejects for a storage failure: both are `void`-called, so a
 * rejection would be unhandled. And the box must never be left showing a state
 * storage does not hold.
 */
export function checkboxSetting(spec: {
  readonly id: string;
  readonly read: () => Promise<boolean>;
  readonly write: (checked: boolean) => Promise<void>;
  readonly unreadable: boolean;
}): CheckboxSetting {
  const box = (): HTMLInputElement | null => {
    const el = document.getElementById(spec.id);
    return el instanceof HTMLInputElement ? el : null;
  };
  const refresh = async (): Promise<void> => {
    const toggle = box();
    if (toggle === null) {
      return;
    }
    try {
      toggle.checked = await spec.read();
    } catch {
      toggle.checked = spec.unreadable;
    }
  };
  const change = async (): Promise<void> => {
    const toggle = box();
    if (toggle === null) {
      return;
    }
    try {
      await spec.write(toggle.checked);
    } catch {
      await refresh();
    }
  };
  return { id: spec.id, refresh, change };
}
