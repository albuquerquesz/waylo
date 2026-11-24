/**
 * Caption layout measures text on every time update. Creating a fresh canvas
 * each time churns garbage during playback, so share one measuring context.
 */
type MeasureContext = Pick<CanvasRenderingContext2D, "font" | "measureText">;

let sharedContext: MeasureContext | null = null;

export function getCaptionMeasureContext(
	createContext: () => MeasureContext | null = () =>
		document.createElement("canvas").getContext("2d"),
): MeasureContext | null {
	if (!sharedContext) {
		sharedContext = createContext();
	}
	return sharedContext;
}

export function resetCaptionMeasureContextForTests(): void {
	sharedContext = null;
}
