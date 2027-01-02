import type { IEventHandler, IView } from "@draftworks/core";

interface MouseDownData {
    time: number;
    key: number;
}

const MOUSE_MIDDLE = 4;
const MOUSE_LEFT = 1;
/** Two taps closer than this in time and space are a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;
/** A touch that moves less than this before it lifts is a tap, not a drag. */
const TAP_MOVE_PX = 10;
/** Two fingers closer than this are as good as one: their distance is mostly noise. */
const MIN_PINCH_PX = 10;

interface TouchPoint {
    x: number;
    y: number;
    time: number;
    /** It was part of a pinch, so lifting it is no tap. */
    pinched?: boolean;
}

/**
 * View navigation for a 2D drafting view: middle-drag pans, wheel zooms, middle
 * double-click fits. There is no orbit - the camera is locked to a plan projection
 * (see ICameraController), so the old rotate bindings and the per-CAD-vendor
 * navigation profiles that selected between them are gone.
 */
export class ThreeViewHandler implements IEventHandler {
    private _lastDown: MouseDownData | undefined;
    private _clearDownId: number | undefined;
    private _offsetPoint: { x: number; y: number } | undefined;
    protected lastPointerEventMap: Map<number, PointerEvent> = new Map();
    protected currentPointerEventMap: Map<number, PointerEvent> = new Map();

    isEnabled = true;

    /**
     * The phone viewer's navigation: one finger (or the left mouse button) drags the
     * view, two fingers pinch, a double tap fits. Off in the full editor, where one
     * finger belongs to selection and only two fingers move the view.
     */
    panMode = false;
    /**
     * CivilSite's touch: two fingers move and zoom together, exactly as far as the fingers
     * do, and a double tap centres the drawing instead of fitting everything in the file.
     */
    smoothTouch = false;
    /** Touches currently down, so a one-finger pan stops the moment a second lands. */
    private readonly _touches = new Map<number, TouchPoint>();
    /** Where the single panning finger was last seen; unset while two are down. */
    private _panLast: { x: number; y: number } | undefined;
    /** The last finished tap, for spotting a double tap. */
    private _lastTap: TouchPoint | undefined;

    dispose() {
        this._touches.clear();
        this.clearTimeout();
        this.lastPointerEventMap.clear();
        this.currentPointerEventMap.clear();
    }

    mouseWheel(view: IView, event: WheelEvent): void {
        view.cameraController.zoom(event.offsetX, event.offsetY, event.deltaY);
        view.update();
    }

    pointerMove(view: IView, event: PointerEvent): void {
        if (event.pointerType === "mouse") {
            this.handleMouseMove(view, event);
        } else {
            this.handleTouchMove(view, event);
        }

        view.update();
    }

    private handleMouseMove(view: IView, event: PointerEvent) {
        if (event.buttons !== MOUSE_MIDDLE && !(this.panMode && event.buttons === MOUSE_LEFT)) {
            return;
        }

        let dx = 0;
        let dy = 0;
        if (this._offsetPoint) {
            dx = event.offsetX - this._offsetPoint.x;
            dy = event.offsetY - this._offsetPoint.y;
            this._offsetPoint = { x: event.offsetX, y: event.offsetY };
        }

        view.cameraController.pan(dx, dy);

        if (dx !== 0 && dy !== 0) this._lastDown = undefined;
    }

    private handleTouchMove(view: IView, event: PointerEvent) {
        if (this.panMode && this._touches.size === 1 && this._panLast) {
            view.cameraController.pan(event.offsetX - this._panLast.x, event.offsetY - this._panLast.y);
            this._panLast = { x: event.offsetX, y: event.offsetY };
            return;
        }

        if (this.smoothTouch) {
            this.followFingers(view, event);
            return;
        }

        if (!this.currentPointerEventMap.has(event.pointerId)) {
            this.currentPointerEventMap.set(event.pointerId, event);
            return;
        }

        // Two-finger gestures only - the three-finger orbit gesture is gone with the
        // rest of the 3D navigation.
        if (this.currentPointerEventMap.size === 2 && this.lastPointerEventMap.size === 2) {
            const last = this.getCenterAndDistance(this.lastPointerEventMap);
            const current = this.getCenterAndDistance(this.currentPointerEventMap);
            const dtCenter = this.distance(current.center.x, current.center.y, last.center.x, last.center.y);
            const dtDistance = current.distance - last.distance;
            if (dtCenter > Math.abs(dtDistance) * 0.5) {
                // 0.5 no meaning, just for scale
                view.cameraController.pan(current.center.x - last.center.x, current.center.y - last.center.y);
            } else {
                view.cameraController.zoom(current.center.x, current.center.y, -dtDistance);
            }
        }

        this.lastPointerEventMap.clear();
        this.lastPointerEventMap = this.currentPointerEventMap;
        this.currentPointerEventMap = new Map();
    }

    /**
     * One of two fingers moved. The point between them stays under them, and the drawing
     * grows by as much as they moved apart.
     */
    private followFingers(view: IView, event: PointerEvent) {
        const finger = this._touches.get(event.pointerId);
        if (!finger) return;
        const last = { x: finger.x, y: finger.y };
        finger.x = event.offsetX;
        finger.y = event.offsetY;
        if (this._touches.size !== 2) return;
        const other = [...this._touches].find(([id]) => id !== event.pointerId)?.[1];
        if (!other) return;

        finger.pinched = other.pinched = true;

        const before = this.distance(last.x, last.y, other.x, other.y);
        const after = this.distance(finger.x, finger.y, other.x, other.y);
        view.cameraController.pan((finger.x - last.x) / 2, (finger.y - last.y) / 2);
        // Fingers touching each other say nothing about how far to zoom.
        if (before < MIN_PINCH_PX || after < MIN_PINCH_PX) return;
        view.cameraController.magnify((finger.x + other.x) / 2, (finger.y + other.y) / 2, after / before);
    }

    private getCenterAndDistance(pointerEvents: Map<number, PointerEvent>) {
        const values = pointerEvents.values();
        const first = values.next().value!;
        const second = values.next().value!;
        const center = {
            x: (first.offsetX + second.offsetX) / 2,
            y: (first.offsetY + second.offsetY) / 2,
        };
        const distance = this.distance(first.offsetX, second.offsetX, first.offsetY, second.offsetY);
        return { center, distance };
    }

    private distance(x1: number, y1: number, x2: number, y2: number) {
        return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
    }

    pointerDown(view: IView, event: PointerEvent): void {
        this.clearTimeout();
        if (event.pointerType === "mouse") {
            this.handleMouseDown(event, view);
        } else {
            this.lastPointerEventMap.set(event.pointerId, event);
            this.touchDown(view, event);
        }
    }

    private touchDown(view: IView, event: PointerEvent) {
        const point = { x: event.offsetX, y: event.offsetY, time: Date.now() };
        this._touches.set(event.pointerId, point);
        if (!this.panMode) return;
        if (this._touches.size !== 1) {
            // A second finger: the pinch code takes over, and no tap is in progress. The
            // first may have dragged the view since it came down.
            const [first] = this._touches.values();
            if (this.smoothTouch && this._panLast) Object.assign(first, this._panLast);
            this._panLast = undefined;
            this._lastTap = undefined;
            return;
        }
        this._panLast = { x: point.x, y: point.y };
        const last = this._lastTap;
        if (
            last &&
            point.time - last.time < DOUBLE_TAP_MS &&
            this.distance(point.x, point.y, last.x, last.y) < DOUBLE_TAP_PX
        ) {
            this._lastTap = undefined;
            if (this.smoothTouch) view.cameraController.centre();
            else view.cameraController.fitContent();
            view.update();
        }
    }

    private touchUp(event: PointerEvent) {
        const down = this._touches.get(event.pointerId);
        const wasSingle = this._touches.size === 1;
        this._touches.delete(event.pointerId);
        this._panLast = undefined;
        // After a pinch the finger still down goes on dragging.
        const [left] = this._touches.values();
        if (this.smoothTouch && this._touches.size === 1) this._panLast = { x: left.x, y: left.y };
        if (!down || !this.panMode) return;
        const moved = this.distance(down.x, down.y, event.offsetX, event.offsetY);
        this._lastTap =
            wasSingle && !down.pinched && moved < TAP_MOVE_PX
                ? { x: event.offsetX, y: event.offsetY, time: Date.now() }
                : undefined;
    }

    private handleMouseDown(event: PointerEvent, view: IView) {
        if (this.panMode && event.buttons === MOUSE_LEFT) {
            this._offsetPoint = { x: event.offsetX, y: event.offsetY };
            return;
        }
        if (this._lastDown && this._lastDown.time + 500 > Date.now() && event.buttons === MOUSE_MIDDLE) {
            this._lastDown = undefined;
            view.cameraController.fitContent();
            view.update();
        } else if (event.buttons === MOUSE_MIDDLE) {
            this._lastDown = {
                time: Date.now(),
                key: event.buttons,
            };
            this._offsetPoint = { x: event.offsetX, y: event.offsetY };
        }
    }

    private clearTimeout() {
        if (this._clearDownId) {
            clearTimeout(this._clearDownId);
            this._clearDownId = undefined;
        }
    }

    pointerOut(view: IView, event: PointerEvent): void {
        this._lastDown = undefined;
        if (event.pointerType !== "mouse" && this._touches.has(event.pointerId)) this.touchUp(event);
        this.lastPointerEventMap.delete(event.pointerId);
        this.currentPointerEventMap.delete(event.pointerId);
    }

    pointerUp(view: IView, event: PointerEvent): void {
        if (event.buttons === MOUSE_MIDDLE && this._lastDown) {
            this._clearDownId = window.setTimeout(() => {
                this._lastDown = undefined;
                this._clearDownId = undefined;
            }, 500);
        }
        this._offsetPoint = undefined;
        if (event.pointerType !== "mouse") this.touchUp(event);
        this.lastPointerEventMap.delete(event.pointerId);
        this.currentPointerEventMap.delete(event.pointerId);
    }

    keyDown(view: IView, event: KeyboardEvent): void {}
}
