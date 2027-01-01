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

/** Playback and exports follow the clock of the recording, not the one of the timeline. */
export function toSourceAnnotations(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
): AnnotationRegion[] {
	if (clips.length === 0) return annotations;
	return annotations.map((annotation) => ({
		...annotation,
		...(translateSpan(annotation, clips, "timeline") ?? NEVER),
	}));
}

/** Keeps annotations over the same recorded content when clips are cut, moved or sped up. */
export function retimeAnnotations(
	annotations: AnnotationRegion[],
	previousClips: ClipRegion[],
	nextClips: ClipRegion[],
): AnnotationRegion[] {
	return annotations.flatMap((annotation) => {
		const source = translateSpan(annotation, previousClips, "timeline");
		if (!source) return [annotation];
		const span = translateSpan(source, nextClips, "source");
		return span ? [{ ...annotation, ...span }] : [];
	});
}

/**
 * Older versions drew timeline times as if they were recording times. What a saved blur was
 * meant to hide is unknown where a clip changes speed, so it covers both readings.
 */
export function widenLegacyCovers(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
): AnnotationRegion[] {
	return annotations.map((annotation) => {
		const span = annotation.type === "blur" && translateSpan(annotation, clips, "source");
		if (!span) return annotation;
		return {
			...annotation,
			startMs: Math.min(annotation.startMs, span.startMs),
			endMs: Math.max(annotation.endMs, span.endMs),
		};
	});
}
