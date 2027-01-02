import { beforeEach, expect, it, vi } from "vitest";
import { type BackdropFront, createBackdropLoader } from "./backdropLoader";

type Decode = { url: string; signal: AbortSignal; onReady: (bitmap: unknown) => void };
const decodes = vi.hoisted(() => [] as Decode[]);
vi.mock("./backdropDecoder", () => ({
	decodeBackdrop: (
		url: string,
		_maxEdge: number,
		signal: AbortSignal,
		onReady: (bitmap: unknown) => void,
	) => decodes.push({ url, signal, onReady }),
}));

beforeEach(() => {
	decodes.length = 0;
});

/** Follows what ends up on the screen: the image in front, or the pixels of the canvas. */
function createScreen() {
	let canvas: unknown = null;
	let front: BackdropFront | null = null;
	const loader = createBackdropLoader({
		maxEdge: 2560,
		paint: (bitmap) => {
			canvas = bitmap;
			return true;
		},
		onFront: (next) => {
			front = next;
		},
	});
	return {
		loader,
		visible: () => (front?.kind === "image" ? front.url : front && canvas),
	};
}
const finish = (url: string, bitmap: unknown = `pixels of ${url}`) => {
	const decode = decodes.find((item) => item.url === url);
	// The decoder never answers a request that was given up.
	if (decode && !decode.signal.aborted) decode.onReady(bitmap);
};

it("shows the thumbnail right away and then the decoded image", () => {
	const { loader, visible } = createScreen();
	loader.show("a.jpg", "a-thumb.webp");
	expect(visible()).toBe("a-thumb.webp");
	finish("a.jpg");
	expect(visible()).toBe("pixels of a.jpg");
});

it("keeps the last choice whatever the order the images become ready", () => {
	const { loader, visible } = createScreen();
	for (const name of ["a", "b", "c"]) loader.show(`${name}.jpg`, `${name}-thumb.webp`);
	finish("b.jpg");
	expect(visible()).toBe("c-thumb.webp");
	finish("c.jpg");
	finish("a.jpg");
	expect(visible()).toBe("pixels of c.jpg");
});

it("keeps the previous background until an image without thumbnail is ready", () => {
	const { loader, visible } = createScreen();
	loader.show("a.jpg", null);
	finish("a.jpg");
	loader.show("mine.png", null);
	expect(visible()).toBe("pixels of a.jpg");
	finish("mine.png");
	expect(visible()).toBe("pixels of mine.png");
});

it("keeps the background in use after many abandoned choices", () => {
	const { loader, visible } = createScreen();
	loader.show("used.jpg", null);
	finish("used.jpg");
	for (let index = 0; index < 20; index++) loader.show(`other-${index}.jpg`, null);
	loader.show("used.jpg", null);
	expect(visible()).toBe("pixels of used.jpg");
	expect(decodes.filter(({ signal }) => !signal.aborted).map(({ url }) => url)).toEqual([
		"used.jpg",
	]);
});

it("ignores an image that gets ready after the background stopped being one", () => {
	const { loader, visible } = createScreen();
	loader.show("slow.jpg", null);
	loader.cancel();
	finish("slow.jpg");
	expect(visible()).toBeNull();
});

it("falls back to the original when it cannot be decoded in the worker", () => {
	const { loader, visible } = createScreen();
	loader.show("odd.svg", null);
	finish("odd.svg", null);
	expect(visible()).toBe("odd.svg");
});
