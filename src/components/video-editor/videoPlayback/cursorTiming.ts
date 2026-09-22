/**
 * Keep a small safety margin for telemetry timestamp jitter. A full midpoint
 * lookback made the cursor visibly late when crossing buttons and hovers.
 */
export const CURSOR_RENDER_LOOKBACK_MS = 4;

export function getCursorRenderTimeMs(timeMs: number): number {
	if (!Number.isFinite(timeMs)) {
		return 0;
	}

	return Math.max(0, timeMs - CURSOR_RENDER_LOOKBACK_MS);
}

/**
 * Keep a cursor spring between its previous position and its current target.
 * The cursor should trail the target when smoothing is enabled, never pass it.
 */
export function clampCursorSpringValue(value: number, previousValue: number, target: number) {
	return Math.min(
		Math.max(value, Math.min(previousValue, target)),
		Math.max(previousValue, target),
	);
}
