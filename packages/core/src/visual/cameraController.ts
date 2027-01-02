import type { IDisposable, IPropertyChanged } from "../foundation";
import type { XYZ, XYZLike } from "../math";

/** What a view shows: the point at its middle, and how much of the drawing it is tall. */
export interface DrawingView {
    readonly x: number;
    readonly y: number;
    readonly height: number;
}

/**
 * The camera is orthographic-only and cannot orbit: this is a 2D drafting app, so the
 * view stays a fixed plan projection and only pans, zooms and fits.
 */
export interface ICameraController extends IPropertyChanged, IDisposable {
    readonly cameraPosition: XYZ;
    readonly cameraTarget: XYZ;
    readonly cameraUp: XYZ;

    /** The part of the drawing on screen, to come back to later. */
    readonly shown: DrawingView;

    /**
     * Frames the drawing. `main` leaves out what lies so far away that the rest would be
     * a speck: a file often holds a title sheet kilometres from its plans.
     */
    fitContent(part?: "all" | "main"): void;
    /** The phone's Centre button: the main part of the drawing, filling the screen. */
    centre(): void;
    show(view: DrawingView): void;
    lookAt(eye: XYZLike, target: XYZLike, up: XYZLike): void;
    pan(dx: number, dy: number): void;
    zoom(x: number, y: number, delta: number): void;
    /** Zooms by any amount, 2 being twice as big, leaving the point under `x`, `y` where it is. */
    magnify(x: number, y: number, times: number): void;
    updateCameraPosionTarget(): void;
}
