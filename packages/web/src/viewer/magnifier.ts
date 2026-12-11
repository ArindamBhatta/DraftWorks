import type { IView, XYZ } from "@draftworks/core";

const SIZE = 132; // CSS px, square
const ZOOM = 2.5;
const GAP = 48; // between the finger and the lens, so the finger never covers it

/**
 * A small lens above the finger, showing the plan under it enlarged with the snap
 * point in the middle - a fingertip hides exactly the corner being picked.
 *
 * It copies the drawing canvas. The view redraws in its own animation frame, which
 * was queued a frame earlier than ours, so by the time ours runs this frame's picture
 * is still in the canvas.
 */
export class Magnifier {
    private readonly canvas = document.createElement("canvas");
    private _finger: { x: number; y: number } | undefined;
    private _snap: XYZ | undefined;
    private _frame: number | undefined;

    constructor(readonly view: IView) {
        this.canvas.className = "dw-magnifier";
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = SIZE * dpr;
        this.canvas.height = SIZE * dpr;
        this.canvas.style.width = `${SIZE}px`;
        this.canvas.style.height = `${SIZE}px`;
        this.canvas.style.display = "none";
        document.body.appendChild(this.canvas);
    }

    /** Where the finger is, in page coordinates; undefined hides the lens. */
    set finger(value: { x: number; y: number } | undefined) {
        this._finger = value;
        this.schedule();
    }

    /** The snapped point the lens centres on, when there is one. */
    set snap(value: XYZ | undefined) {
        this._snap = value;
        this.schedule();
    }

    dispose() {
        if (this._frame !== undefined) cancelAnimationFrame(this._frame);
        this.canvas.remove();
    }

    private schedule() {
        if (this._frame !== undefined) return;
        // Make sure the view draws this frame, so there is a picture to copy.
        this.view.update();
        this._frame = requestAnimationFrame(() => {
            this._frame = undefined;
            this.draw();
        });
    }

    private draw() {
        const finger = this._finger;
        const source = this.view.dom?.querySelector("canvas");
        if (!finger || !source) {
            this.canvas.style.display = "none";
            return;
        }
        const rect = source.getBoundingClientRect();
        // Centre on the snap point if there is one, else on the finger.
        let cx = finger.x - rect.left;
        let cy = finger.y - rect.top;
        if (this._snap) {
            const xy = this.view.worldToScreen(this._snap);
            cx = xy.x;
            cy = xy.y;
        }

        const scaleX = source.width / rect.width;
        const scaleY = source.height / rect.height;
        const half = SIZE / ZOOM / 2;
        const ctx = this.canvas.getContext("2d")!;
        const w = this.canvas.width;
        const h = this.canvas.height;
        ctx.fillStyle =
            getComputedStyle(document.documentElement)
                .getPropertyValue("--viewport-background-color")
                .trim() || "#000";
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
            source,
            (cx - half) * scaleX,
            (cy - half) * scaleY,
            half * 2 * scaleX,
            half * 2 * scaleY,
            0,
            0,
            w,
            h,
        );
        // Cross hair, with a square where the snap point is.
        ctx.strokeStyle = this._snap ? "#ff9800" : "#888";
        ctx.lineWidth = Math.max(1, w / SIZE);
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, h * 0.4);
        ctx.moveTo(w / 2, h * 0.6);
        ctx.lineTo(w / 2, h);
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w * 0.4, h / 2);
        ctx.moveTo(w * 0.6, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();
        if (this._snap) {
            const s = w * 0.06;
            ctx.lineWidth = 2 * (w / SIZE);
            ctx.strokeRect(w / 2 - s, h / 2 - s, s * 2, s * 2);
        }

        // Above the finger; below it when there is no room at the top.
        let left = finger.x - SIZE / 2;
        let top = finger.y - SIZE - GAP;
        if (top < 4) top = finger.y + GAP;
        left = Math.min(Math.max(4, left), window.innerWidth - SIZE - 4);
        Object.assign(this.canvas.style, { display: "block", left: `${left}px`, top: `${top}px` });
    }
}
