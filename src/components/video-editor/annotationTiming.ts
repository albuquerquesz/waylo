import {
	type AnnotationRegion,
	type ClipRegion,
	getClipSourceEndMs,
	sortClipRegions,
} from "./types";

type Span = { startMs: number; endMs: number };
type Clock = "timeline" | "source";

const NEVER: Span = { startMs: Number.NEGATIVE_INFINITY, endMs: Number.NEGATIVE_INFINITY };

/**
 * Translates a span between the timeline and the recording, covering every clip it touches.
 * Null when it touches none. Ends left over a cut keep their distance to the nearest clip, so
 * a clip trimmed and stretched back finds the annotation where it was.
 */
function translateSpan(span: Span, clips: ClipRegion[], from: Clock): Span | null {
	const to: Clock = from === "timeline" ? "source" : "timeline";
	const pieces = sortClipRegions(clips).map((clip) => {
		const source = { startMs: clip.startMs, endMs: getClipSourceEndMs(clip) };
		const timeline = { startMs: clip.startMs, endMs: clip.endMs };
		const speed = (source.endMs - source.startMs) / (timeline.endMs - timeline.startMs) || 1;
		const rate = from === "timeline" ? speed : 1 / speed;
		const clocks = { timeline, source };
		return {
			...clocks,
			translate: (timeMs: number) => clip.startMs + (timeMs - clip.startMs) * rate,
		};
	});
	const touched = pieces.filter(
		(piece) => span.startMs < piece[from].endMs && span.endMs > piece[from].startMs,
	);
	if (touched.length === 0) return null;

	const first = touched[0];
	const last = touched[touched.length - 1];
	const previousEndMs = pieces[pieces.indexOf(first) - 1]?.[to].endMs ?? 0;
	const nextStartMs = pieces[pieces.indexOf(last) + 1]?.[to].startMs ?? Number.POSITIVE_INFINITY;
	return {
		startMs: Math.round(
			Math.min(
				Math.max(previousEndMs, first.translate(span.startMs)),
				...touched.map((piece) =>
					piece.translate(Math.max(span.startMs, piece[from].startMs)),
				),
			),
		),
		endMs: Math.round(
			Math.max(
				Math.min(nextStartMs, last.translate(span.endMs)),
				...touched.map((piece) => piece.translate(Math.min(span.endMs, piece[from].endMs))),
			),
		),
	};
}

function getRecordedSpan(annotation: AnnotationRegion, clips: ClipRegion[]): Span | null {
	return annotation.recordedSpan ?? translateSpan(annotation, clips, "timeline");
}

/** Moves the bar of an annotation to where the clips show its part of the recording. */
function placeAnnotation(
	{ recordedSpan: _previous, ...annotation }: AnnotationRegion,
	recorded: Span,
	clips: ClipRegion[],
): AnnotationRegion {
	const { startMs, endMs } = annotation;
	const isOverClip = clips.some((clip) => startMs < clip.endMs && endMs > clip.startMs);
	const timelineEndMs = Math.max(0, ...clips.map((clip) => clip.endMs));
	// Out of sight, the bar stays where it was unless that would put it over other content.
	const hidden = isOverClip
		? { startMs: timelineEndMs, endMs: timelineEndMs + endMs - startMs }
		: { startMs, endMs };
	const placed = { ...annotation, ...(translateSpan(recorded, clips, "source") ?? hidden) };
	const derived = translateSpan(placed, clips, "timeline");
	const isExact = derived?.startMs === recorded.startMs && derived.endMs === recorded.endMs;
	return isExact ? placed : { ...placed, recordedSpan: recorded };
}

/** Playback and exports follow the clock of the recording, not the one of the timeline. */
export function toSourceAnnotations(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
): AnnotationRegion[] {
	// Without clips the whole recording plays, and both clocks are the same.
	const unmapped = clips.length === 0 ? null : NEVER;
	return annotations.map((annotation) => ({
		...annotation,
		...(getRecordedSpan(annotation, clips) ?? unmapped),
	}));
}

/** Keeps annotations over the same recorded content when clips are cut, moved or sped up. */
export function retimeAnnotations(
	annotations: AnnotationRegion[],
	previousClips: ClipRegion[],
	nextClips: ClipRegion[],
): AnnotationRegion[] {
	return annotations.map((annotation) => {
		const recorded = getRecordedSpan(annotation, previousClips);
		return recorded ? placeAnnotation(annotation, recorded, nextClips) : annotation;
	});
}

/**
 * Drops the annotations that were over a deleted clip and are not over any other. Covers stay:
 * stretching a neighbor clip can bring back what they hide.
 */
export function dropAnnotationsOfDeletedClip(
	annotations: AnnotationRegion[],
	deletedClip: ClipRegion,
	remainingClips: ClipRegion[],
): AnnotationRegion[] {
	const isOver = (annotation: AnnotationRegion, clips: ClipRegion[]) => {
		const recorded = getRecordedSpan(annotation, [deletedClip, ...remainingClips]);
		return recorded !== null && translateSpan(recorded, clips, "source") !== null;
	};
	return annotations.filter(
		(annotation) =>
			annotation.type === "blur" ||
			!isOver(annotation, [deletedClip]) ||
			isOver(annotation, remainingClips),
	);
}

/**
 * Older versions drew timeline times as if they were recording times. Annotations keep showing up
 * when they did. What a cover was meant to hide is unknown where a clip changes speed, so it also
 * covers what its bar was over.
 */
export function migrateLegacyAnnotations(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
): AnnotationRegion[] {
	if (clips.length === 0) return annotations;
	return annotations.map((annotation) => {
		const { startMs, endMs } = annotation;
		const shown = annotation.type === "blur" && translateSpan(annotation, clips, "timeline");
		const recorded = shown
			? {
					startMs: Math.min(startMs, shown.startMs),
					endMs: Math.max(endMs, shown.endMs),
				}
			: { startMs, endMs };
		return placeAnnotation(annotation, recorded, clips);
	});
}
