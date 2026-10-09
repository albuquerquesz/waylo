import { describe, expect, it, vi } from "vitest";
import { renderNativeCursorFrame } from "./cursorRenderer";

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
