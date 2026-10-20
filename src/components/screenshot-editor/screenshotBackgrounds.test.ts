import { afterEach, expect, it, vi } from "vitest";
import {
	getScreenshotBackgroundImage,
	loadScreenshotBackgroundImage,
} from "./screenshotBackgrounds";

afterEach(() => vi.unstubAllGlobals());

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
