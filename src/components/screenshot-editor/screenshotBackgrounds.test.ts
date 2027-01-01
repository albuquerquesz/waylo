import { afterEach, expect, it, vi } from "vitest";
import {
	getScreenshotBackgroundImage,
	getScreenshotBackgroundPreview,
	loadScreenshotBackgroundImage,
	loadScreenshotBackgroundPreview,
} from "./screenshotBackgrounds";

type PreviewRequest = { id: number; url: string; maxEdge: number };
const worker = vi.hoisted(() => ({
	posted: [] as PreviewRequest[],
	terminate: vi.fn(),
	reply: (_data: { id: number; bitmap?: unknown }) => undefined as unknown,
}));
vi.mock("./screenshotBackgroundPreview.worker?worker", () => ({
	default: class {
		onmessage: (event: { data: unknown }) => void = () => undefined;
		constructor() {
			worker.reply = (data) => this.onmessage({ data });
		}
		postMessage(request: PreviewRequest) {
			worker.posted.push(request);
		}
		terminate() {
			worker.terminate();
		}
	},
}));

afterEach(() => vi.unstubAllGlobals());

const PREVIEW_URL = "tauri://localhost/wallpapers/";

it("decodes previews in the worker without touching the original on the main thread", async () => {
	const imageConstructor = vi.fn();
	vi.stubGlobal("Image", imageConstructor);
	const src = `${PREVIEW_URL}large.jpg`;
	const loading = loadScreenshotBackgroundPreview(src);
	expect(loadScreenshotBackgroundPreview(src)).toBe(loading);

	const request = worker.posted.at(-1)!;
	expect(request.url).toBe(src);
	expect(request.maxEdge).toBeLessThanOrEqual(2560);
	const bitmap = { width: 2560, height: 1440, close: vi.fn() };
	worker.reply({ id: request.id, bitmap });

	expect(await loading).toBe(bitmap);
	expect(getScreenshotBackgroundPreview(src)).toBe(bitmap);
	expect(imageConstructor).not.toHaveBeenCalled();
	expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it("falls back to the original when the worker cannot decode it", async () => {
	let image: { onload: () => void };
	vi.stubGlobal(
		"Image",
		class {
			constructor() {
				image = this as unknown as typeof image;
			}
		},
	);
	const loading = loadScreenshotBackgroundPreview(`${PREVIEW_URL}odd.jpg`);
	worker.reply({ id: worker.posted.at(-1)!.id });
	await vi.waitFor(() => expect(image).toBeDefined());
	image!.onload();
	expect(await loading).toBe(image!);
});

it("closes evicted preview bitmaps", async () => {
	const bitmaps = [];
	for (const name of ["a", "b", "c", "d"]) {
		const loading = loadScreenshotBackgroundPreview(`${PREVIEW_URL}evict-${name}.jpg`);
		const bitmap = { width: 10, height: 10, close: vi.fn() };
		bitmaps.push(bitmap);
		worker.reply({ id: worker.posted.at(-1)!.id, bitmap });
		await loading;
	}
	expect(bitmaps.map((bitmap) => bitmap.close.mock.calls.length)).toEqual([1, 0, 0, 0]);
});

it("deduplicates pending loads and caches decoded images", async () => {
	let image: { onload: () => void; src: string };
	vi.stubGlobal(
		"Image",
		class {
			constructor() {
				image = this as unknown as typeof image;
			}
		},
	);
	const first = loadScreenshotBackgroundImage("test-background.png");
	expect(loadScreenshotBackgroundImage("test-background.png")).toBe(first);
	expect(getScreenshotBackgroundImage("test-background.png")).toBeUndefined();
	image!.onload();
	expect(await first).toBe(image!);
	expect(await loadScreenshotBackgroundImage("test-background.png")).toBe(image!);
});

it("rejects unreadable images and allows retry", async () => {
	let image: { onerror: () => void };
	const imageConstructor = vi.fn();
	vi.stubGlobal(
		"Image",
		class {
			constructor() {
				imageConstructor();
				image = this as unknown as typeof image;
			}
		},
	);
	const first = loadScreenshotBackgroundImage("broken.png");
	const rejection = expect(first).rejects.toThrow("Failed to load screenshot background");
	image!.onerror();
	await rejection;
	const retry = loadScreenshotBackgroundImage("broken.png");
	const retryRejection = expect(retry).rejects.toThrow();
	image!.onerror();
	await retryRejection;
	expect(imageConstructor).toHaveBeenCalledTimes(2);
});

it("waits for decode before caching", async () => {
	let image: { onload: () => void; decode: () => Promise<void> };
	let finishDecode: () => void = () => undefined;
	vi.stubGlobal(
		"Image",
		class {
			decode = () =>
				new Promise<void>((resolve) => {
					finishDecode = resolve;
				});
			constructor() {
				image = this as unknown as typeof image;
			}
		},
	);
	const loading = loadScreenshotBackgroundImage("decoded.png");
	image!.onload();
	await Promise.resolve();
	expect(getScreenshotBackgroundImage("decoded.png")).toBeUndefined();
	finishDecode();
	expect(await loading).toBe(image!);
	expect(getScreenshotBackgroundImage("decoded.png")).toBe(image!);
});

it("evicts the least recently used images", async () => {
	let image: { onload: () => void };
	vi.stubGlobal(
		"Image",
		class {
			constructor() {
				image = this as unknown as typeof image;
			}
		},
	);
	const load = async (src: string) => {
		const loading = loadScreenshotBackgroundImage(src);
		image.onload();
		return loading;
	};
	await load("lru-a.png");
	await load("lru-b.png");
	await load("lru-c.png");
	getScreenshotBackgroundImage("lru-a.png");
	await load("lru-d.png");
	expect(getScreenshotBackgroundImage("lru-a.png")).toBeDefined();
	expect(getScreenshotBackgroundImage("lru-b.png")).toBeUndefined();
	expect(getScreenshotBackgroundImage("lru-c.png")).toBeDefined();
	expect(getScreenshotBackgroundImage("lru-d.png")).toBeDefined();
});
