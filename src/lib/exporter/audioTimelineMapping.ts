import type { ClipRegion, SpeedRegion } from "@/components/video-editor/types";

/**
 * Time bases used by imported audio:
 * - timeline: where the region sits in the editor. A sped up clip is shorter here.
 * - source: the recording's own clock, which trims and speed regions refer to.
 * - output: the exported file. Imported audio always plays at 1x on it.
 */

export interface TimelineSlice {
	sourceStartMs: number;
	sourceEndMs: number;
	speed: number;
}

// Non-overlapping slices of the source, without trimmed parts, tagged with their speed.
export function buildTimelineSlices(
	sourceDurationMs: number,
	trimRegions: Array<{ startMs: number; endMs: number }>,
	speedRegions: SpeedRegion[],
): TimelineSlice[] {
	const boundaries = new Set<number>([0, sourceDurationMs]);

	for (const region of [...trimRegions, ...speedRegions]) {
		if (region.startMs >= 0 && region.startMs <= sourceDurationMs) {
			boundaries.add(region.startMs);
		}
		if (region.endMs >= 0 && region.endMs <= sourceDurationMs) boundaries.add(region.endMs);
	}

	const sorted = [...boundaries].sort((a, b) => a - b);
	const slices: TimelineSlice[] = [];

	for (let i = 0; i < sorted.length - 1; i++) {
		const start = sorted[i];
		const end = sorted[i + 1];
		if (end - start < 0.001) continue;

		const midpoint = (start + end) / 2;
		if (trimRegions.some((trim) => midpoint >= trim.startMs && midpoint < trim.endMs)) {
			continue;
		}

		const speedRegion = speedRegions.find(
			(region) => midpoint >= region.startMs && midpoint < region.endMs,
		);
		slices.push({ sourceStartMs: start, sourceEndMs: end, speed: speedRegion?.speed ?? 1 });
	}

	return slices;
}

export function sourceTimeToOutputTime(sourceMs: number, slices: TimelineSlice[]): number {
	let outputMs = 0;

	for (const slice of slices) {
		if (sourceMs <= slice.sourceStartMs) break;
		outputMs += (Math.min(sourceMs, slice.sourceEndMs) - slice.sourceStartMs) / slice.speed;
	}

	return outputMs;
}

// A clip starts at the same instant on both clocks and covers `duration * speed` of source.
export function timelineToSourceTime(timelineMs: number, clips: ClipRegion[]): number {
	let previousSourceEndMs: number | null = null;

	for (const clip of [...clips].sort((a, b) => a.startMs - b.startMs)) {
		if (timelineMs < clip.startMs) return clip.startMs;
		const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
		if (timelineMs <= clip.endMs) return clip.startMs + (timelineMs - clip.startMs) * speed;
		previousSourceEndMs = clip.startMs + (clip.endMs - clip.startMs) * speed;
	}

	return previousSourceEndMs ?? timelineMs;
}
