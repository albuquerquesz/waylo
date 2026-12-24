import arrowUrl from "../../../assets/cursors/waylo/arrow.svg";
import closedHandUrl from "../../../assets/cursors/waylo/closed-hand.svg";
import crosshairUrl from "../../../assets/cursors/waylo/crosshair.svg";
import notAllowedUrl from "../../../assets/cursors/waylo/not-allowed.svg";
import openHandUrl from "../../../assets/cursors/waylo/open-hand.svg";
import pointerUrl from "../../../assets/cursors/waylo/pointer.svg";
import resizeEwUrl from "../../../assets/cursors/waylo/resize-ew.svg";
import resizeNsUrl from "../../../assets/cursors/waylo/resize-ns.svg";
import textUrl from "../../../assets/cursors/waylo/text.svg";
import type { CursorStyle, CursorTelemetryPoint } from "../types";

type CursorAssetKey = NonNullable<CursorTelemetryPoint["cursorType"]>;

export type UploadedCursorAsset = {
	url: string;
	fallbackAnchor: {
		x: number;
		y: number;
	};
	preserveCanvas?: boolean;
};

// Hotspots are expressed in the 64 unit viewBox of the Waylo cursor drawings.
function asset(url: string, hotspotX: number, hotspotY: number): UploadedCursorAsset {
	// The canvas is preserved so wide cursors (resize, hands) keep their size next to the arrow.
	return {
		url,
		fallbackAnchor: { x: hotspotX / 64, y: hotspotY / 64 },
		preserveCanvas: true,
	};
}

export const cursorSetAssets: Record<"waylo", Record<CursorAssetKey, UploadedCursorAsset>> = {
	waylo: {
		arrow: asset(arrowUrl, 12, 6),
		text: asset(textUrl, 32, 32),
		pointer: asset(pointerUrl, 26.5, 6),
		crosshair: asset(crosshairUrl, 32, 32),
		"open-hand": asset(openHandUrl, 32, 32),
		"closed-hand": asset(closedHandUrl, 32, 32),
		"resize-ew": asset(resizeEwUrl, 32, 32),
		"resize-ns": asset(resizeNsUrl, 32, 32),
		"not-allowed": asset(notAllowedUrl, 12, 6),
	},
};

// The arrow, outline included, is 57 of the 64 viewBox units tall.
const WAYLO_SIZE_MULTIPLIER = 64 / 57;

export function getCursorStyleSizeMultiplier(style: CursorStyle) {
	return style === "waylo" || style === "waylo-inverted" ? WAYLO_SIZE_MULTIPLIER : 1;
}

export const uploadedCursorAssets = cursorSetAssets.waylo;
