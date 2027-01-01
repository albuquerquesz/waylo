import { expect, it } from "vitest";
import { paintBackdrop } from "./backdropPainting";

function createContext() {
	const calls: unknown[][] = [];
	const context = {
		fillStyle: "",
		fillRect: (...area: number[]) => calls.push(["fill", context.fillStyle, ...area]),
		drawImage: (_image: unknown, ...area: number[]) => calls.push(["draw", ...area]),
	};
	return { context: context as unknown as CanvasRenderingContext2D, calls };
}
const image = { width: 400, height: 100 } as ImageBitmap;

it("paints the base color under the image only when there is one", () => {
	const withBase = createContext();
	paintBackdrop(withBase.context, image, "#202124");
	expect(withBase.calls).toEqual([
		["fill", "#202124", 0, 0, 400, 100],
		["draw", 0, 0],
	]);
	const withoutBase = createContext();
	paintBackdrop(withoutBase.context, image);
	expect(withoutBase.calls).toEqual([["draw", 0, 0]]);
});
