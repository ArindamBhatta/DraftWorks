import { ObjectStorage } from "../objectStorage";

let saving = true;

/** Remembers a setting as what new drawings start with, unless `withoutSavingDefaults` is running. */
export function saveDefault(key: string, value: object): void {
    if (saving) ObjectStorage.default.setValue(key, value);
}

/**
 * Runs `action` without letting it change what new drawings start with. Settings that come
 * out of a file belong to that drawing; only the user's own choices are their defaults.
 */
export function withoutSavingDefaults<T>(action: () => T): T {
    const before = saving;
    saving = false;
    try {
        return action();
    } finally {
        saving = before;
    }
}
