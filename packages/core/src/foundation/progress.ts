/**
 * Reports how far a long operation has got, for the busy indicator to show - `done` out
 * of `total`, in whatever units the operation counts (entities, for an import). Optional
 * wherever it is accepted: an operation with nobody watching just never calls it.
 */
export type ProgressReporter = (done: number, total: number) => void;

/**
 * Lets the browser paint, take input and run timers before the caller carries on. What a
 * long operation awaits between slices of work, so the page keeps responding - and on a
 * phone is not flagged as frozen - while it runs.
 */
export function yieldToBrowser(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
