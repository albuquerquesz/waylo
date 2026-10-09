import { describe, expect, it, vi } from "vitest";
import {
	DEFAULT_CURSOR_CONFIG,
	getCursorVisualState,
	getNativeCursorClickEffect,
	renderNativeCursorFrame,
} from "./cursorRenderer";

describe("native cursor canvas placement", () => {
	it.each([1, 1.5, 2])("keeps a fractional hotspot fixed at resolution %s", (resolution) => {
		const context = {
			setTransform: vi.fn(),
			clearRect: vi.fn(),
			drawImage: vi.fn(),
			imageSmoothingEnabled: false,
		};
		const canvas = {
			width: 100,
			height: 100,
			style: {},
			getContext: () => context,
		} as unknown as HTMLCanvasElement;
		const frame = {
			src: "data:image/png;base64,test",
			image: {} as HTMLImageElement,
			width: 12.75,
			height: 19.5,
			anchorX: 0.14,
			anchorY: 0.06,
		};
		const position = { x: 80.25, y: 40.6 };
		const placement = renderNativeCursorFrame(canvas, frame, position, resolution)!;
		const [, offsetX, offsetY, width, height] = context.drawImage.mock.calls[0];
		expect(placement.x * resolution).toBeCloseTo(Math.round(placement.x * resolution));
		expect(placement.y * resolution).toBeCloseTo(Math.round(placement.y * resolution));
		expect(placement.x + offsetX + frame.anchorX * width).toBeCloseTo(position.x);
		expect(placement.y + offsetY + frame.anchorY * height).toBeCloseTo(position.y);
		expect(canvas.width / resolution).toBeGreaterThanOrEqual(offsetX + width);
		expect(canvas.height / resolution).toBeGreaterThanOrEqual(offsetY + height);
		expect(context.clearRect).toHaveBeenCalledWith(0, 0, canvas.width, canvas.height);
	});
});

describe("native click animation", () => {
	const samples = [
		{ timeMs: 0, cx: 0.2, cy: 0.3, cursorType: "arrow" as const },
		{
			timeMs: 100,
			cx: 0.2,
			cy: 0.3,
			cursorType: "arrow" as const,
			interactionType: "click" as const,
		},
		{
			timeMs: 120,
			cx: 0.8,
			cy: 0.7,
			cursorType: "arrow" as const,
			interactionType: "move" as const,
		},
	];
	const viewport = { x: 10, y: 20, width: 1920, height: 1080 };

	it("starts on button down, stays at click position and disappears after duration", () => {
		expect(getNativeCursorClickEffect(samples, 99, viewport, DEFAULT_CURSOR_CONFIG)).toBeNull();
		const start = getNativeCursorClickEffect(samples, 100, viewport, DEFAULT_CURSOR_CONFIG)!;
		expect(start.progress).toBe(1);
		expect(start.x).toBe(394);
		expect(start.y).toBe(344);
		const moved = getNativeCursorClickEffect(samples, 300, viewport, DEFAULT_CURSOR_CONFIG)!;
		expect(moved.x).toBe(start.x);
		expect(moved.y).toBe(start.y);
		expect(moved.progress).toBeCloseTo(2 / 3);
		expect(
			getNativeCursorClickEffect(samples, 701, viewport, DEFAULT_CURSOR_CONFIG),
		).toBeNull();
		// Seeking backwards recomputes the same animation, without a wall clock.
		expect(getNativeCursorClickEffect(samples, 100, viewport, DEFAULT_CURSOR_CONFIG)).toEqual(
			start,
		);
	});

	it.each([
		"click",
		"double-click",
		"right-click",
		"middle-click",
	] as const)("animates %s", (interactionType) => {
		const state = getCursorVisualState([{ ...samples[1], interactionType }], 100, 350, 600);
		expect(state.clickProgress).toBe(1);
	});

	it("respects disabled effect and hidden or cropped click points", () => {
		expect(
			getNativeCursorClickEffect(samples, 100, viewport, {
				...DEFAULT_CURSOR_CONFIG,
				clickEffect: "none",
			}),
		).toBeNull();
		expect(
			getNativeCursorClickEffect(
				[{ ...samples[1], visible: false }],
				100,
				viewport,
				DEFAULT_CURSOR_CONFIG,
			),
		).toBeNull();
		expect(
			getNativeCursorClickEffect(
				samples,
				100,
				{ ...viewport, sourceCrop: { x: 0.5, y: 0, width: 0.5, height: 1 } },
				DEFAULT_CURSOR_CONFIG,
			),
		).toBeNull();
	});
});
