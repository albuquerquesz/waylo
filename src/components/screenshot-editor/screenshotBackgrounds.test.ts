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
