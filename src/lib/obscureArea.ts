export const COVER_COLOR = "#202124";

/** Color of a covered area: the one chosen for it, if any. It never depends on what is hidden. */
export function getCoverColor(chosen?: string) {
	return chosen && chosen !== "transparent" ? chosen : COVER_COLOR;
}

/**
 * Hides an area behind a solid color. Nothing of what is below may be used in it: text was
 * recovered even from blurs too strong to be read.
 */
export function obscureArea(
	context: CanvasRenderingContext2D,
	area: { x: number; y: number; width: number; height: number },
	chosenColor?: string,
) {
	// Whole pixels, or the ones on the edges would be only partly covered.
	const left = Math.floor(area.x);
	const top = Math.floor(area.y);
	const width = Math.ceil(area.x + area.width) - left;
	const height = Math.ceil(area.y + area.height) - top;
	context.save();
	context.globalAlpha = 1;
	// The chosen color comes from a file and could be translucent or invalid.
	for (const color of [COVER_COLOR, getCoverColor(chosenColor)]) {
		context.fillStyle = color;
		context.fillRect(left, top, width, height);
	}
	context.restore();
}
