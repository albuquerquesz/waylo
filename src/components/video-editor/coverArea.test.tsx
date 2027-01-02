import type { Dispatch, SetStateAction } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useAnnotationRegionCommands } from "./hooks/useAnnotationRegionCommands";
import { useTimelineProjection } from "./hooks/useTimelineProjection";
import { normalizeProjectEditor } from "./projectPersistence";
import { type AnnotationRegion, type CropRegion, DEFAULT_CROP_REGION } from "./types";

const WHOLE = DEFAULT_CROP_REGION;
const MIDDLE: CropRegion = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
const RIGHT: CropRegion = { x: 0.5, y: 0, width: 0.5, height: 1 };
const annotation = (
	type: AnnotationRegion["type"],
	[x, y, width, height]: number[],
	crop?: CropRegion,
) =>
	({
		id: "a",
		type,
		startMs: 0,
		endMs: 1000,
		position: { x, y },
		size: { width, height },
		zIndex: 1,
		crop,
	}) as AnnotationRegion;

function renderHook<T>(hook: () => T): T {
	let result: T | undefined;
	const Probe = () => {
		result = hook();
		return null;
	};
	renderToStaticMarkup(<Probe />);
	return result as T;
}

/** What the preview and the exports receive, as areas of the frame. */
function shown(region: AnnotationRegion, cropRegion: CropRegion) {
	const timeline = {
		annotationRegions: [region],
		clipRegions: [],
		trimRegions: [],
		speedRegions: [],
		zoomRegions: [],
		autoCaptions: [],
	} as unknown as Parameters<typeof useTimelineProjection>[0]["timeline"];
	return renderHook(() =>
		useTimelineProjection({
			timeline,
			cropRegion,
			duration: 10,
			currentTime: 0,
			nextClipIdRef: { current: 1 },
			initializedRef: { current: true },
			autoFullTrackIdRef: { current: null },
			autoFullTrackEndRef: { current: null },
		}),
	).effectiveAnnotationRegions.map(({ position, size }) =>
		[position.x, position.y, size.width, size.height].map((value) => +value.toFixed(6)),
	);
}

function edit(
	region: AnnotationRegion,
	cropRegion: CropRegion,
	run: (commands: ReturnType<typeof useAnnotationRegionCommands>) => void,
) {
	let annotations = [region];
	const ignore = () => undefined;
	const setAnnotationRegions: Dispatch<SetStateAction<AnnotationRegion[]>> = (next) => {
		annotations = typeof next === "function" ? next(annotations) : next;
	};
	run(
		renderHook(() =>
			useAnnotationRegionCommands({
				cropRegion,
				setAnnotationRegions,
				selectedAnnotationId: null,
				setSelectedAnnotationId: ignore,
				setSelectedZoomId: ignore,
				nextAnnotationIdRef: { current: 1 },
				nextAnnotationZIndexRef: { current: 1 },
			}),
		),
	);
	return annotations[0];
}
const place = (region: AnnotationRegion, crop: CropRegion, area: number[]) =>
	edit(region, crop, ({ handleAnnotationAreaChange }) => {
		const [x, y, width, height] = area;
		handleAnnotationAreaChange("a", { position: { x, y }, size: { width, height } });
	});

describe("covers when the video is cropped", () => {
	it("stay over the same content", () => {
		const cover = annotation("blur", [30, 40, 20, 10], WHOLE);
		expect(shown(cover, MIDDLE)).toEqual([[10, 30, 40, 20]]);
		// Undoing the crop.
		expect(shown(cover, WHOLE)).toEqual([[30, 40, 20, 10]]);
		// Placed with a crop, which is then removed.
		expect(shown(annotation("blur", [10, 30, 40, 20], MIDDLE), WHOLE)).toEqual([
			[30, 40, 20, 10],
		]);
	});

	it("cover only what is left in the frame, and come back with the rest", () => {
		const cover = annotation("blur", [40, 40, 20, 10], WHOLE);
		expect(shown(cover, RIGHT)).toEqual([[0, 40, 20, 10]]);
		expect(shown(annotation("blur", [10, 40, 20, 10], WHOLE), RIGHT)).toEqual([]);
		expect(shown(cover, WHOLE)).toEqual([[40, 40, 20, 10]]);
	});

	it("leave other annotations where they are in the frame", () => {
		expect(shown(annotation("text", [30, 40, 20, 10]), MIDDLE)).toEqual([[30, 40, 20, 10]]);
	});

	it("go where they are dragged, with the part outside of the frame", () => {
		const cover = annotation("blur", [40, 40, 20, 10], WHOLE);
		const moved = place(cover, RIGHT, [10, 50, 20, 10]);
		expect(shown(moved, WHOLE)).toEqual([[45, 50, 20, 10]]);
		const resized = place(cover, RIGHT, [0, 40, 30, 10]);
		expect(shown(resized, WHOLE)).toEqual([[40, 40, 25, 10]]);
	});

	it("keep what is hidden when they are only clicked", () => {
		const cover = annotation("blur", [40, 40, 20, 10], WHOLE);
		expect(place(cover, RIGHT, [0.000001, 40, 20, 10])).toBe(cover);
	});

	it("remember the crop they were created or placed with", () => {
		const created = edit(annotation("text", [10, 30, 40, 20]), MIDDLE, (commands) =>
			commands.handleAnnotationTypeChange("a", "blur"),
		);
		expect(shown(created, MIDDLE)).toEqual([[10, 30, 40, 20]]);
		expect(shown(created, WHOLE)).toEqual([[30, 40, 20, 10]]);
		const text = edit(created, WHOLE, (commands) =>
			commands.handleAnnotationTypeChange("a", "text"),
		);
		expect(shown(text, WHOLE)).toEqual([[30, 40, 20, 10]]);
		expect(text.crop).toBeUndefined();
	});

	it("open from older projects where they were for the saved crop", () => {
		const open = (region: AnnotationRegion) =>
			normalizeProjectEditor({ cropRegion: MIDDLE, annotationRegions: [region] })
				.annotationRegions[0];
		const old = open(annotation("blur", [10, 30, 40, 20]));
		expect(shown(old, MIDDLE)).toEqual([[10, 30, 40, 20]]);
		expect(shown(old, WHOLE)).toEqual([[30, 40, 20, 10]]);
		expect(open(annotation("blur", [30, 40, 20, 10], WHOLE)).crop).toEqual(WHOLE);
		expect(open(annotation("text", [10, 30, 40, 20]))).not.toHaveProperty("crop");
	});
});
