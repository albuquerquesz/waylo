import { describe, expect, it } from "vitest";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import {
	blurHandlePoint,
	blurImagePointToCanvas,
	blurRegionOf,
	centeredBlurRegion,
	cursorForBlurHandle,
	findTiledBlur,
	hitTestBlurHandle,
	hitTestBlurRegions,
	moveBlurRegion,
	removeBlurRegion,
	resizeBlurRegion,
	setBlurRegion,
} from "./screenshotBlurSelection";
import { createScreenshotHistory, screenshotHistoryReducer } from "./screenshotHistory";
import { computeDeviceLayout } from "./screenshotDevices";
import {
	applyHomography,
	homographyFromRect,
	invertHomography,
	tiltQuad,
} from "./screenshotPerspective";

const blur = (id: string, x: number, y: number, width: number, height: number, extra = {}) =>
	({
		id,
		type: "blur",
		x,
		y,
		width,
		height,
		mode: "pixelate",
		strength: 12,
		...extra,
	}) as ScreenshotAnnotation;

const documentWith = (annotations: ScreenshotAnnotation[]): ScreenshotDocument => ({
	version: 1,
	source: { path: "image.png", width: 200, height: 100 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations,
});

describe("hitTestBlurRegions", () => {
	const annotations = [
		blur("a", 10, 10, 50, 40),
		blur("b", 40, 20, 50, 40),
		{
			id: "legacy",
			type: "blur",
			x: 100,
			y: 10,
			width: 40,
			height: 40,
		} as ScreenshotAnnotation,
		{
			id: "box",
			type: "rectangle",
			x: 150,
			y: 10,
			width: 40,
			height: 40,
		} as ScreenshotAnnotation,
	];

	it("picks the topmost region and allows a small tolerance", () => {
		expect(hitTestBlurRegions(annotations, { x: 45, y: 30 }, 0)).toBe("b");
		expect(hitTestBlurRegions(annotations, { x: 20, y: 20 }, 0)).toBe("a");
		expect(hitTestBlurRegions(annotations, { x: 8, y: 20 }, 0)).toBeNull();
		expect(hitTestBlurRegions(annotations, { x: 8, y: 20 }, 3)).toBe("a");
	});

	it("never selects legacy blur or other annotation types", () => {
		expect(hitTestBlurRegions(annotations, { x: 120, y: 30 }, 4)).toBeNull();
		expect(hitTestBlurRegions(annotations, { x: 170, y: 30 }, 4)).toBeNull();
	});

	it("tests the ellipse, not its bounding box, for round regions", () => {
		const round = [blur("e", 0, 0, 100, 100, { shape: "ellipse" })];
		expect(hitTestBlurRegions(round, { x: 50, y: 50 }, 0)).toBe("e");
		expect(hitTestBlurRegions(round, { x: 5, y: 5 }, 0)).toBeNull();
		expect(hitTestBlurRegions(round, { x: -2, y: 50 }, 3)).toBe("e");
	});

	it("handles regions stored with a negative size", () => {
		const flipped = [blur("f", 60, 50, -50, -40)];
		expect(blurRegionOf(flipped[0])).toEqual({ x: 10, y: 10, width: 50, height: 40 });
		expect(hitTestBlurRegions(flipped, { x: 20, y: 20 }, 0)).toBe("f");
	});
});

describe("blur handles", () => {
	const region = { x: 10, y: 20, width: 100, height: 60 };

	it("places eight handles on corners and edge midpoints", () => {
		expect(blurHandlePoint(region, "nw")).toEqual({ x: 10, y: 20 });
		expect(blurHandlePoint(region, "se")).toEqual({ x: 110, y: 80 });
		expect(blurHandlePoint(region, "n")).toEqual({ x: 60, y: 20 });
		expect(blurHandlePoint(region, "w")).toEqual({ x: 10, y: 50 });
	});

	it("hits the handle nearest the pointer within the tolerance", () => {
		expect(hitTestBlurHandle(region, { x: 12, y: 22 }, 4)).toBe("nw");
		expect(hitTestBlurHandle(region, { x: 60, y: 18 }, 4)).toBe("n");
		expect(hitTestBlurHandle(region, { x: 60, y: 50 }, 4)).toBeNull();
	});

	it("prefers corners and drops edge handles on regions too small to separate them", () => {
		const small = { x: 0, y: 0, width: 10, height: 10 };
		expect(hitTestBlurHandle(small, { x: 5, y: 0 }, 4)).not.toBe("n");
		expect(hitTestBlurHandle(small, { x: 1, y: 1 }, 4)).toBe("nw");
	});

	it("maps handles to resize cursors", () => {
		expect(cursorForBlurHandle("n")).toBe("ns-resize");
		expect(cursorForBlurHandle("e")).toBe("ew-resize");
		expect(cursorForBlurHandle("nw")).toBe("nwse-resize");
		expect(cursorForBlurHandle("sw")).toBe("nesw-resize");
	});
});

describe("moveBlurRegion", () => {
	const region = { x: 20, y: 10, width: 40, height: 30 };

	it("translates by whole source pixels", () => {
		expect(moveBlurRegion(region, 5.4, -3.2, 200, 100)).toEqual({
			x: 25,
			y: 7,
			width: 40,
			height: 30,
		});
	});

	it("slides along the image edge without shrinking the region", () => {
		expect(moveBlurRegion(region, -500, 500, 200, 100)).toEqual({
			x: 0,
			y: 70,
			width: 40,
			height: 30,
		});
		expect(moveBlurRegion(region, 500, -500, 200, 100)).toEqual({
			x: 160,
			y: 0,
			width: 40,
			height: 30,
		});
	});
});

describe("resizeBlurRegion", () => {
	const region = { x: 40, y: 30, width: 60, height: 40 };
	const resize = (
		handle: Parameters<typeof resizeBlurRegion>[1],
		dx: number,
		dy: number,
		keep = false,
	) => resizeBlurRegion(region, handle, dx, dy, 200, 100, keep);

	it("moves only the dragged edges and keeps the opposite ones fixed", () => {
		expect(resize("e", 20, 15)).toEqual({ x: 40, y: 30, width: 80, height: 40 });
		expect(resize("nw", -10, -5)).toEqual({ x: 30, y: 25, width: 70, height: 45 });
		expect(resize("s", 3, 10)).toEqual({ x: 40, y: 30, width: 60, height: 50 });
	});

	it("keeps the region inside the image", () => {
		expect(resize("se", 500, 500)).toEqual({ x: 40, y: 30, width: 160, height: 70 });
		expect(resize("nw", -500, -500)).toEqual({ x: 0, y: 0, width: 100, height: 70 });
	});

	it("flips when the handle crosses the opposite edge", () => {
		expect(resize("e", -80, 0)).toEqual({ x: 20, y: 30, width: 20, height: 40 });
		expect(resize("n", 0, 60)).toEqual({ x: 40, y: 70, width: 60, height: 20 });
	});

	it("never goes below the minimum size", () => {
		expect(resize("e", -60, 0)).toEqual({ x: 40, y: 30, width: 2, height: 40 });
		expect(resize("e", -59, 0).width).toBe(2);
		expect(resize("w", 59, 0)).toEqual({ x: 98, y: 30, width: 2, height: 40 });
		expect(
			resizeBlurRegion({ x: 0, y: 0, width: 10, height: 10 }, "w", 100, 0, 11, 10),
		).toMatchObject({ width: 2 });
	});

	it("keeps the aspect ratio from a corner when asked", () => {
		const out = resize("se", 30, 5, true);
		expect(out.x).toBe(40);
		expect(out.y).toBe(30);
		expect(out.width / out.height).toBeCloseTo(60 / 40, 1);
		expect(out.width).toBe(90);
	});

	it("keeps the aspect ratio inside the image when a corner drag runs out of room", () => {
		const out = resize("se", 500, 500, true);
		expect(out.x + out.width).toBeLessThanOrEqual(200);
		expect(out.y + out.height).toBeLessThanOrEqual(100);
		expect(out.width / out.height).toBeCloseTo(1.5, 1);
	});

	it("scales the other axis around the center for an edge handle with aspect lock", () => {
		const out = resize("e", 30, 0, true);
		expect(out).toEqual({ x: 40, y: 20, width: 90, height: 60 });
	});

	it("falls back to the start region when the image cannot hold a region", () => {
		const tiny = { x: 0, y: 0, width: 2, height: 2 };
		expect(resizeBlurRegion(tiny, "e", 5, 0, 2, 2)).toEqual(tiny);
	});
});

describe("centeredBlurRegion", () => {
	it("centers the requested size and clamps it to small images", () => {
		expect(centeredBlurRegion(200, 100, { width: 80, height: 40 })).toEqual({
			x: 60,
			y: 30,
			width: 80,
			height: 40,
		});
		expect(centeredBlurRegion(50, 30, { width: 80, height: 40 })).toEqual({
			x: 0,
			y: 0,
			width: 50,
			height: 30,
		});
	});
});

describe("document updates", () => {
	const doc = documentWith([
		blur("a", 10, 10, 50, 40),
		{ id: "legacy", type: "blur", x: 0, y: 0, width: 20, height: 20 } as ScreenshotAnnotation,
	]);

	it("moves only the targeted new-style region", () => {
		const next = setBlurRegion("a", { x: 30, y: 12, width: 50, height: 40 })(doc);
		expect(next.annotations[0]).toMatchObject({
			id: "a",
			x: 30,
			y: 12,
			mode: "pixelate",
			strength: 12,
		});
		expect(next.annotations[1]).toBe(doc.annotations[1]);
		expect(doc.annotations[0].x).toBe(10);
	});

	it("leaves the document untouched for legacy blur, unknown ids and no change", () => {
		const region = { x: 1, y: 1, width: 5, height: 5 };
		expect(setBlurRegion("legacy", region)(doc)).toBe(doc);
		expect(setBlurRegion("missing", region)(doc)).toBe(doc);
		expect(setBlurRegion(null, region)(doc)).toBe(doc);
		expect(setBlurRegion("a", blurRegionOf(doc.annotations[0]))(doc)).toBe(doc);
	});

	it("removes a new-style region but never a legacy one", () => {
		expect(removeBlurRegion("a")(doc).annotations.map((item) => item.id)).toEqual(["legacy"]);
		expect(removeBlurRegion("legacy")(doc)).toBe(doc);
		expect(findTiledBlur(doc.annotations, "legacy")).toBeNull();
		expect(findTiledBlur(doc.annotations, "a")?.id).toBe("a");
	});
});

describe("blurImagePointToCanvas", () => {
	it("offsets by the padding on a flat card", () => {
		expect(
			blurImagePointToCanvas({ x: 10, y: 20 }, { padding: 48, layout: null, tilt: null }),
		).toEqual({
			x: 58,
			y: 68,
		});
	});

	it("follows the tilted card and inverts back to the source point", () => {
		const quad = tiltQuad(200, 100, { x: 20, y: -25, z: 5 });
		const forward = homographyFromRect(200, 100, quad);
		const view = { padding: 32, layout: null, tilt: forward };
		const corner = blurImagePointToCanvas({ x: 0, y: 0 }, view);
		expect(corner.x).toBeCloseTo(quad[0].x + 32, 6);
		expect(corner.y).toBeCloseTo(quad[0].y + 32, 6);
		const mapped = blurImagePointToCanvas({ x: 70, y: 30 }, view);
		const back = applyHomography(invertHomography(forward), {
			x: mapped.x - 32,
			y: mapped.y - 32,
		});
		expect(back.x).toBeCloseTo(70, 6);
		expect(back.y).toBeCloseTo(30, 6);
	});

	it("uses the device layout placement, with and without tilt", () => {
		const layout = computeDeviceLayout(1200, 800, 40, { model: "macbook", panX: 0, panY: -1 });
		const point = blurImagePointToCanvas(
			{ x: 100, y: 50 },
			{ padding: 40, layout, tilt: null },
		);
		expect(point).toEqual({ x: layout.imageX + 100, y: layout.imageY + 50 });
		const quad = tiltQuad(layout.deviceWidth, layout.deviceHeight, { x: 0, y: 20, z: 0 });
		const forward = homographyFromRect(layout.deviceWidth, layout.deviceHeight, quad);
		const tilted = blurImagePointToCanvas(
			{ x: 100, y: 50 },
			{ padding: 40, layout, tilt: forward },
		);
		const back = applyHomography(invertHomography(forward), {
			x: tilted.x - layout.deviceX,
			y: tilted.y - layout.deviceY,
		});
		expect(back.x + layout.deviceX).toBeCloseTo(point.x, 6);
		expect(back.y + layout.deviceY).toBeCloseTo(point.y, 6);
	});
});

describe("keyboard edits through the history", () => {
	const start = () => createScreenshotHistory(documentWith([blur("a", 50, 40, 40, 30)]));

	it("counts a burst of arrow key repeats as one undo step", () => {
		let history = screenshotHistoryReducer(start(), { type: "begin" });
		for (let repeat = 0; repeat < 5; repeat++) {
			history = screenshotHistoryReducer(history, { type: "begin" });
			history = screenshotHistoryReducer(history, {
				type: "preview",
				update: (current) =>
					setBlurRegion(
						"a",
						moveBlurRegion(blurRegionOf(current.annotations[0]), 1, 0, 200, 100),
					)(current),
			});
		}
		history = screenshotHistoryReducer(history, { type: "finish" });
		expect(history.current.annotations[0].x).toBe(55);
		expect(history.past).toHaveLength(1);
		const undone = screenshotHistoryReducer(history, { type: "undo" });
		expect(undone.current.annotations[0].x).toBe(50);
	});

	it("deletes a region in one step and brings it back with undo", () => {
		const deleted = screenshotHistoryReducer(start(), {
			type: "commit",
			update: removeBlurRegion("a"),
		});
		expect(deleted.current.annotations).toHaveLength(0);
		const restored = screenshotHistoryReducer(deleted, { type: "undo" });
		expect(restored.current.annotations.map((item) => item.id)).toEqual(["a"]);
	});

	it("does not create an undo step for a nudge against the image edge", () => {
		let history = screenshotHistoryReducer(
			createScreenshotHistory(documentWith([blur("a", 0, 0, 40, 30)])),
			{ type: "begin" },
		);
		history = screenshotHistoryReducer(history, {
			type: "preview",
			update: (current) =>
				setBlurRegion(
					"a",
					moveBlurRegion(blurRegionOf(current.annotations[0]), -1, -1, 200, 100),
				)(current),
		});
		history = screenshotHistoryReducer(history, { type: "finish" });
		expect(history.past).toHaveLength(0);
	});
});
