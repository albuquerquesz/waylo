export type ScreenshotViewMode = "fit" | "native";

type Size = { width: number; height: number };

export const SCREENSHOT_VIEWPORT_PADDING = 32;

/** Keep the displayed canvas origin on the physical pixel grid while scrolling. */
export function screenshotPixelOffset(position: number, devicePixelRatio: number): number {
	return Math.round(position * devicePixelRatio) / devicePixelRatio - position;
}

/** Native inspection maps each canvas pixel to one physical display pixel. */
export function screenshotDisplayScale(
	mode: ScreenshotViewMode,
	canvas: Size,
	viewport: Size,
	devicePixelRatio: number,
): number {
	if (canvas.width <= 0 || canvas.height <= 0) return 0;
	const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
	const nativeScale = 1 / ratio;
	if (mode === "native") return nativeScale;
	const width = Math.max(0, viewport.width - SCREENSHOT_VIEWPORT_PADDING * 2);
	const height = Math.max(0, viewport.height - SCREENSHOT_VIEWPORT_PADDING * 2);
	return Math.min(nativeScale, width / canvas.width, height / canvas.height);
}
