import { beforeEach, expect, it, vi } from "vitest";
import { coverRect, paintBlurredBackdrop } from "./blurredBackdrop";

beforeEach(() => {
	vi.stubGlobal(
		"ImageData",
		class {
			constructor(
				public data: Uint8ClampedArray,
				public width: number,
				public height: number,
			) {}
		},
	);
});

const image = { width: 400, height: 100 } as ImageBitmap;

it("covers and centers", () => {
	expect(coverRect({ width: 400, height: 100 }, { width: 200, height: 100 })).toEqual({
		x: -100,
		y: 0,
		width: 400,
		height: 100,
	});
});

it("blurs on a smaller copy and covers the whole canvas with it", () => {
	const black = Uint8ClampedArray.from([0, 0, 0, 255]);
	const white = Uint8ClampedArray.from([255, 255, 255, 255]);
	const scratchCalls: unknown[][] = [];
	let written: Uint8ClampedArray | undefined;
	const scratch = {
		width: 0,
		height: 0,
		getContext: () => ({
			drawImage: (...args: unknown[]) => scratchCalls.push(args),
			getImageData: (_x: number, _y: number, width: number, height: number) => {
				const data = new Uint8ClampedArray(width * height * 4);
				for (let index = 0; index < width * height; index++) {
					data.set(index % width < width / 2 ? black : white, index * 4);
				}
				return { data };
			},
			putImageData: ({ data }: { data: Uint8ClampedArray }) => {
				written = data;
			},
		}),
	};
	const target = { drawImage: (...args: unknown[]) => targetCalls.push(args.slice(1)) };
	const targetCalls: unknown[][] = [];
	paintBlurredBackdrop(
		{ width: 200, height: 100, getContext: () => target } as unknown as HTMLCanvasElement,
		image,
		image,
		4,
		scratch as unknown as HTMLCanvasElement,
	);
	expect(scratchCalls).toEqual([[image, -50, 0, 200, 50]]);
	expect(targetCalls).toEqual([[0, 0, 200, 100]]);
	const row = Array.from({ length: 100 }, (_, x) => written?.[x * 4]);
	expect(row[0]).toBe(0);
	expect(row[49]).toBeGreaterThan(60);
	expect(row[50]).toBeLessThan(195);
	expect(row[99]).toBe(255);
});

it("still draws an image whose pixels cannot be read", () => {
	vi.spyOn(console, "warn").mockImplementationOnce(() => undefined);
	const drawImage = vi.fn();
	const scratch = {
		getContext: () => ({
			drawImage: () => undefined,
			getImageData: () => {
				throw new DOMException("The operation is insecure.", "SecurityError");
			},
		}),
	} as unknown as HTMLCanvasElement;
	paintBlurredBackdrop(
		{
			width: 200,
			height: 100,
			getContext: () => ({ drawImage }),
		} as unknown as HTMLCanvasElement,
		image,
		image,
		4,
		scratch,
	);
	expect(drawImage).toHaveBeenCalledWith(scratch, 0, 0, 200, 100);
});
