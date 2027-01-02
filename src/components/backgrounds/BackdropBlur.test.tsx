// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { paintBlurredBackdrop, paintBlurredPixels, readBackdrop } from "@/lib/blurredBackdrop";
import { BackdropImage } from "./BackdropImage";
import type { createBackdropLoader } from "./backdropLoader";

type Worker = {
	jobs: { sigma: number }[];
	terminated: boolean;
	onmessage: (event: { data: unknown }) => void;
	onerror: () => void;
};
const mocks = vi.hoisted(() => ({
	workers: [] as Worker[],
	loader: undefined as unknown as Parameters<typeof createBackdropLoader>[0],
}));
vi.mock("./backdropBlur.worker?worker", () => ({
	default: class {
		jobs: Worker["jobs"] = [];
		terminated = false;
		onmessage = () => undefined;
		onerror = () => undefined;
		constructor() {
			mocks.workers.push(this);
		}
		postMessage(job: { sigma: number }) {
			this.jobs.push(job);
		}
		terminate() {
			this.terminated = true;
		}
	},
}));
vi.mock("./backdropLoader", () => ({
	createBackdropLoader: (options: typeof mocks.loader) => {
		mocks.loader = options;
		return { show: () => undefined, cancel: () => undefined };
	},
}));
vi.mock("@/lib/blurredBackdrop", () => ({
	readBackdrop: vi.fn((_scratch, _image, _source, target, sigma) => ({
		pixels: new Uint8ClampedArray(4),
		...target,
		sigma,
	})),
	paintBlurredPixels: vi.fn(),
	paintBlurredBackdrop: vi.fn(),
}));

const URL = "tauri://localhost/wallpapers/wallpaper10.jpg";
const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
let root: Root;
let host: HTMLDivElement;
let resize: () => void;
let observed: unknown[];

beforeEach(() => {
	vi.clearAllMocks();
	mocks.workers.length = 0;
	observed = [];
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("devicePixelRatio", 1);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(callback: () => void) {
				resize = callback;
			}
			observe(element: unknown) {
				observed.push(element);
			}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(450);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
	host = document.createElement("div");
	root = createRoot(host);
});
afterEach(() => {
	act(() => root.unmount());
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const render = (props: Partial<Parameters<typeof BackdropImage>[0]> = {}) =>
	act(() => root.render(<BackdropImage url={URL} blur={2} {...props} />));
/** The full image is decoded and painted in the first canvas. */
const decoded = () =>
	act(() => {
		mocks.loader.paint({ width: 2560, height: 1440 } as ImageBitmap);
		mocks.loader.onFront({ kind: "canvas" });
	});
const showImage = (url: string) => act(() => mocks.loader.onFront({ kind: "image", url }));
const finishBlur = () =>
	act(() => mocks.workers[0].onmessage({ data: new Uint8ClampedArray(4).fill(9) }));
const canvases = () => [...host.querySelectorAll("canvas")];
const image = () => host.querySelector("img") as HTMLImageElement;
const blurs = () => mocks.workers.flatMap(({ jobs }) => jobs.map(({ sigma }) => sigma));
const withPixels = () => {
	vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(640);
	vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(360);
};
const loadImage = (type: "load" | "error") => act(() => image().dispatchEvent(new Event(type)));

it("keeps the base color under pictures with transparent parts", () => {
	render({ base: "#202124", blur: 0 });
	showImage(URL);
	expect(image().style.background).toBe("#202124");
	decoded();
	expect(context.fillStyle).toBe("#202124");
	expect(context.fillRect).toHaveBeenCalledWith(0, 0, 2560, 1440);
});

it("never shows the sharp picture under the blurred one", () => {
	render();
	decoded();
	finishBlur();
	expect(canvases().map((canvas) => canvas.style.visibility)).toEqual(["hidden", ""]);
	showImage(URL);
	expect(image().style.visibility).toBe("hidden");
	render({ blur: 0 });
	decoded();
	expect(canvases().map((canvas) => canvas.style.visibility)).toEqual(["visible"]);
});

it("keeps the sharp picture until the blurred one is ready", () => {
	render({ blur: 0 });
	decoded();
	for (let turn = 0; turn < 2; turn++) {
		render({ blur: 2 });
		expect(canvases()[0].style.visibility).toBe("visible");
		act(() => mocks.workers[turn].onmessage({ data: new Uint8ClampedArray(4) }));
		expect(canvases()[0].style.visibility).toBe("hidden");
		render({ blur: 0 });
		expect(canvases()[0].style.visibility).toBe("visible");
	}
});

it("shows the next picture sharp after a broken one, until it is blurred", () => {
	render();
	decoded();
	finishBlur();
	showImage(URL);
	loadImage("error");
	expect(image().style.visibility).toBe("hidden");
	decoded();
	expect(canvases()[0].style.visibility).toBe("visible");
	finishBlur();
	expect(canvases()[0].style.visibility).toBe("hidden");
});

it("blurs away from the editor, at the size and sharpness of the screen", () => {
	vi.stubGlobal("devicePixelRatio", 2);
	render();
	decoded();
	expect(vi.mocked(readBackdrop).mock.lastCall?.slice(2)).toEqual([
		{ width: 2560, height: 1440 },
		{ width: 1600, height: 900 },
		4,
	]);
	expect(paintBlurredPixels).not.toHaveBeenCalled();
	finishBlur();
	expect(vi.mocked(paintBlurredPixels).mock.lastCall?.[2]).toMatchObject({
		pixels: new Uint8ClampedArray(4).fill(9),
		width: 1600,
	});
	expect([canvases()[1].width, canvases()[1].height]).toEqual([1600, 900]);
	expect(paintBlurredBackdrop).not.toHaveBeenCalled();
});

it("is drawn again for a new picture, another blur and another size", () => {
	render();
	decoded();
	finishBlur();
	decoded();
	finishBlur();
	expect(blurs()).toEqual([2, 2]);
	render({ blur: 5 });
	finishBlur();
	expect(blurs()).toEqual([2, 2, 5]);
	expect(observed).toEqual([canvases()[1]]);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
	act(() => resize());
	finishBlur();
	expect(vi.mocked(readBackdrop).mock.lastCall?.[3]).toEqual({ width: 400, height: 450 });
	expect(paintBlurredPixels).toHaveBeenCalledTimes(4);
});

it("only does the last of the changes made while it was busy", () => {
	render({ blur: 1 });
	decoded();
	for (const blur of [2, 3, 4, 5]) render({ blur });
	expect(blurs()).toEqual([1]);
	finishBlur();
	expect(blurs()).toEqual([1, 5]);
	finishBlur();
	expect(blurs()).toEqual([1, 5]);
});

it("drops the blur of a background that is no longer the chosen one", () => {
	render();
	decoded();
	decoded();
	finishBlur();
	expect(paintBlurredPixels).not.toHaveBeenCalled();
	finishBlur();
	expect(paintBlurredPixels).toHaveBeenCalledTimes(1);
});

it("does not blur thumbnails", () => {
	render();
	withPixels();
	showImage("/wallpapers/thumbnails/wallpaper10.jpg");
	loadImage("load");
	expect(readBackdrop).not.toHaveBeenCalled();
	decoded();
	expect(blurs()).toEqual([2]);
});

it("shows nothing for a broken picture, even with a blur in progress", () => {
	const onError = vi.fn();
	render({ onError });
	decoded();
	finishBlur();
	expect(canvases()[1].width).toBe(800);
	act(() => resize());
	showImage(URL);
	loadImage("error");
	finishBlur();
	expect(onError).toHaveBeenCalledTimes(1);
	expect(canvases()[1].width).toBe(0);
	expect(canvases()[1].style.visibility).toBe("hidden");
	expect(paintBlurredPixels).toHaveBeenCalledTimes(1);
	decoded();
	finishBlur();
	expect(canvases()[1].width).toBe(800);
	expect(canvases()[1].style.visibility).toBe("");
});

it("blurs pictures the worker could not decode, once they are loaded", () => {
	render();
	showImage(URL);
	expect(blurs()).toEqual([]);
	withPixels();
	loadImage("load");
	expect(vi.mocked(readBackdrop).mock.lastCall?.[1]).toBe(image());
});

it("blurs in the editor itself when the worker is not available", () => {
	render();
	decoded();
	act(() => mocks.workers[0].onerror());
	expect(paintBlurredBackdrop).toHaveBeenCalledTimes(1);
	act(() => resize());
	expect(mocks.workers).toHaveLength(2);
});

it("does not wait forever for a worker that never answers", () => {
	vi.useFakeTimers();
	render();
	decoded();
	act(() => vi.advanceTimersByTime(1999));
	expect(paintBlurredBackdrop).not.toHaveBeenCalled();
	act(() => vi.advanceTimersByTime(1));
	expect(mocks.workers[0].terminated).toBe(true);
	expect(paintBlurredBackdrop).toHaveBeenCalledTimes(1);
	expect(canvases()[0].style.visibility).toBe("hidden");
	render({ blur: 3 });
	act(() => mocks.workers[1].onmessage({ data: new Uint8ClampedArray(4) }));
	act(() => vi.advanceTimersByTime(5000));
	expect(mocks.workers[1].terminated).toBe(false);
	expect(paintBlurredBackdrop).toHaveBeenCalledTimes(1);
});

it("stops the worker and frees the pixels when it goes away", () => {
	render();
	decoded();
	const blurred = canvases()[1];
	render({ blur: 0 });
	expect(mocks.workers[0].terminated).toBe(true);
	expect(blurred.width).toBe(0);
});
