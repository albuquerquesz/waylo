import type { Dispatch, SetStateAction } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { isAnnotationActive } from "@/lib/exporter/annotationRenderer";
import { widenLegacyCovers } from "./annotationTiming";
import { buildExportRenderOptions } from "./export/buildExportRenderOptions";
import { useClipRegionCommands } from "./hooks/useClipRegionCommands";
import { useTimelineProjection } from "./hooks/useTimelineProjection";
import type { AnnotationRegion, ClipRegion } from "./types";

const clip = (id: string, startMs: number, endMs: number, speed = 1): ClipRegion => ({
	id,
	startMs,
	endMs,
	speed,
});
const cover = (startMs: number, endMs: number, type: AnnotationRegion["type"] = "blur") =>
	({ id: "cover", type, startMs, endMs, zIndex: 1 }) as AnnotationRegion;
const spans = (annotations: AnnotationRegion[]) =>
	annotations.map(({ startMs, endMs }) => [startMs, endMs]);

function renderHook<T>(hook: () => T): T {
	let result: T | undefined;
	const Probe = () => {
		result = hook();
		return null;
	};
	renderToStaticMarkup(<Probe />);
	return result as T;
}

/** What the exporters receive for a timeline. */
function exported(annotationRegions: AnnotationRegion[], clipRegions: ClipRegion[]) {
	const timeline = {
		annotationRegions,
		clipRegions,
		trimRegions: [],
		speedRegions: [],
		zoomRegions: [],
		autoCaptions: [],
	} as unknown as Parameters<typeof useTimelineProjection>[0]["timeline"];
	const projection = renderHook(() =>
		useTimelineProjection({
			timeline,
			duration: 10,
			currentTime: 0,
			nextClipIdRef: { current: 1 },
			initializedRef: { current: true },
			autoFullTrackIdRef: { current: null },
			autoFullTrackEndRef: { current: null },
		}),
	);
	return buildExportRenderOptions({
		...projection,
		appearance: { webcam: {} },
		timeline,
	} as unknown as Parameters<typeof buildExportRenderOptions>[0]).annotationRegions;
}

const nextClipIdRef = { current: 10 };

/** Runs one of the clip commands and returns the timeline it leaves behind. */
function edit(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
	run: (commands: ReturnType<typeof useClipRegionCommands>) => void,
	selectedClipId: string | null = null,
) {
	const state = { annotations, clips };
	const set =
		<K extends keyof typeof state>(key: K): Dispatch<SetStateAction<(typeof state)[K]>> =>
		(next) => {
			state[key] = typeof next === "function" ? next(state[key]) : next;
		};
	const commands = renderHook(() =>
		useClipRegionCommands({
			clipRegions: clips,
			setClipRegions: set("clips"),
			zoomRegions: [],
			setZoomRegions: vi.fn(),
			setAnnotationRegions: set("annotations"),
			setSpeedRegions: vi.fn(),
			setAudioRegions: vi.fn(),
			selectedClipId,
			setSelectedClipId: vi.fn(),
			setSelectedZoomId: vi.fn(),
			setSelectedAnnotationId: vi.fn(),
			setSelectedAudioId: vi.fn(),
			setSelectedCaptionId: vi.fn(),
			setActiveEffectSection: vi.fn(),
			nextClipIdRef,
			t: (key) => key,
		}),
	);
	run(commands);
	return state;
}

describe("annotations in exports", () => {
	it.each<[string, ClipRegion[], [number, number], [number, number]]>([
		["without clips", [], [1500, 2500], [1500, 2500]],
		["a cut before", [clip("a", 700, 4000)], [1500, 2500], [1500, 2500]],
		["a cut inside", [clip("a", 0, 1800), clip("b", 2100, 4000)], [1500, 2500], [1500, 2500]],
		["a cut after", [clip("a", 0, 3000)], [1500, 2500], [1500, 2500]],
		["a fast clip", [clip("a", 0, 2000, 2)], [750, 1250], [1500, 2500]],
		[
			"a fast section",
			[clip("a", 0, 1500), clip("b", 1500, 2000, 2), clip("c", 2500, 4000)],
			[1500, 2000],
			[1500, 2500],
		],
		[
			"a slow section",
			[clip("a", 0, 1000), clip("b", 1000, 4000, 0.5)],
			[2000, 4000],
			[1500, 2500],
		],
		[
			"from a fast clip into the next one",
			[clip("a", 0, 1000, 2), clip("b", 2000, 4000)],
			[500, 2500],
			[1000, 2500],
		],
		[
			// Splitting a fast clip makes both halves start in the same stretch of the recording.
			"halves that share part of the recording",
			[clip("a", 0, 1000, 2), clip("b", 1000, 2000, 2)],
			[1000, 2000],
			[1000, 3000],
		],
		[
			"only the first of those halves covered",
			[clip("a", 0, 1000, 2), clip("b", 1000, 2000, 2)],
			[500, 900],
			[1000, 1800],
		],
		[
			"three pieces that share part of the recording",
			[clip("a", 0, 1000, 2), clip("b", 1000, 2000, 2), clip("c", 2000, 3000, 2)],
			[500, 1900],
			[1000, 2800],
		],
	])("follow the recording with %s", (_name, clips, timeline, source) => {
		expect(spans(exported([cover(...timeline)], clips))).toEqual([source]);
	});

	it("are never drawn when they are over a cut", () => {
		const [region] = exported(
			[cover(1200, 1800)],
			[clip("a", 0, 1000, 2), clip("b", 3000, 4000)],
		);
		for (let timeMs = 0; timeMs <= 4000; timeMs += 10) {
			expect(isAnnotationActive(region, timeMs)).toBe(false);
		}
	});
});

describe("annotations while clips are edited", () => {
	const whole = [clip("a", 0, 4000)];

	it("stay over the same content when a clip changes speed", () => {
		for (const speed of [0.5, 1.5, 2, 4]) {
			const next = edit(
				[cover(1500, 2500)],
				whole,
				(c) => c.handleClipSpeedChange(speed),
				"a",
			);
			expect(next.clips[0].speed).toBe(speed);
			const [[startMs, endMs]] = spans(exported(next.annotations, next.clips));
			expect(Math.abs(startMs - 1500)).toBeLessThanOrEqual(speed);
			expect(Math.abs(endMs - 2500)).toBeLessThanOrEqual(speed);
			const back = edit(next.annotations, next.clips, (c) => c.handleClipSpeedChange(1), "a");
			expect(Math.abs(back.annotations[0].endMs - 2500)).toBeLessThanOrEqual(speed);
		}
	});

	it("keep hiding what is left when a clip is trimmed over them", () => {
		const start = edit([cover(1500, 2500)], whole, (c) =>
			c.handleClipSpanChange("a", { start: 2000, end: 4000 }),
		);
		expect(spans(exported(start.annotations, start.clips))).toEqual([[1500, 2500]]);
		const end = edit([cover(1500, 2500)], whole, (c) =>
			c.handleClipSpanChange("a", { start: 0, end: 2000 }),
		);
		expect(spans(exported(end.annotations, end.clips))).toEqual([[1500, 2500]]);
		const stretched = edit(end.annotations, end.clips, (c) =>
			c.handleClipSpanChange("a", { start: 0, end: 4000 }),
		);
		expect(spans(stretched.annotations)).toEqual([[1500, 2500]]);
	});

	it("are whole again when the last of their clips is stretched back", () => {
		const clips = [clip("a", 0, 1800), clip("b", 2100, 4000)];
		const trimmed = edit([cover(1500, 2500)], clips, (c) =>
			c.handleClipSpanChange("b", { start: 2100, end: 2300 }),
		);
		const next = edit(trimmed.annotations, trimmed.clips, (c) =>
			c.handleClipSpanChange("b", { start: 2100, end: 4000 }),
		);
		expect(spans(next.annotations)).toEqual([[1500, 2500]]);
	});

	it("follow the content of a fast clip whose start is trimmed", () => {
		const next = edit([cover(1000, 1500)], [clip("a", 0, 2000, 2)], (c) =>
			c.handleClipSpanChange("a", { start: 500, end: 2000 }),
		);
		expect(spans(exported(next.annotations, next.clips))).toEqual([[2000, 3000]]);
	});

	it("survive when a piece in the middle is split off and deleted", () => {
		const first = edit([cover(1500, 2500)], whole, (c) => c.handleClipSplit(1800));
		const second = edit(first.annotations, first.clips, (c) => c.handleClipSplit(2100));
		const middle = second.clips.find((item) => item.startMs === 1800);
		const next = edit(second.annotations, second.clips, (c) =>
			c.handleClipDelete(middle?.id ?? ""),
		);
		expect(next.clips).toHaveLength(2);
		expect(spans(next.annotations)).toEqual([[1500, 2500]]);
	});

	it("follow their content when a fast clip is split", () => {
		const next = edit([cover(1000, 1500)], [clip("a", 0, 2000, 2)], (c) =>
			c.handleClipSplit(800),
		);
		const [[startMs, endMs]] = spans(exported(next.annotations, next.clips));
		expect(startMs).toBeLessThanOrEqual(2000);
		expect(endMs).toBeGreaterThanOrEqual(3000);
	});

	it("go away with the clip they were over, and only then", () => {
		const clips = [clip("a", 0, 1000), clip("b", 1000, 2000)];
		const remove = (annotation: AnnotationRegion) =>
			spans(edit([annotation], clips, (c) => c.handleClipDelete("b")).annotations);
		expect(remove(cover(1200, 1800))).toEqual([]);
		expect(remove(cover(200, 800))).toEqual([[200, 800]]);
		expect(remove(cover(3000, 3500))).toEqual([[3000, 3500]]);
	});
});

describe("covers saved by older versions", () => {
	it("cover both what the timeline showed and what was exported", () => {
		const [region] = widenLegacyCovers([cover(1500, 2000)], [clip("a", 0, 2000, 2)]);
		const [[startMs, endMs]] = spans(exported([region], [clip("a", 0, 2000, 2)]));
		expect(startMs).toBeLessThanOrEqual(1500);
		expect(endMs).toBeGreaterThanOrEqual(4000);
	});

	it("do not change without speed changes, and other annotations never do", () => {
		const cut = [clip("a", 0, 1800), clip("b", 2100, 4000)];
		expect(spans(widenLegacyCovers([cover(1500, 2500)], cut))).toEqual([[1500, 2500]]);
		const fast = [clip("a", 0, 2000, 2)];
		expect(spans(widenLegacyCovers([cover(1500, 2000, "text")], fast))).toEqual([[1500, 2000]]);
	});
});
