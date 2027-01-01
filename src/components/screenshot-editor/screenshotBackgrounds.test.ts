import { afterEach, expect, it, vi } from "vitest";
import {
	loadScreenshotBackgroundImage,
	screenshotBackgroundLoadUrl,
} from "./screenshotBackgrounds";

vi.mock("@tauri-apps/api/core", () => ({
	convertFileSrc: (path: string, protocol: string) =>
		`${protocol}://localhost/${encodeURIComponent(path)}`,
}));
afterEach(() => vi.unstubAllGlobals());

function stubImage(outcome: "load" | "error") {
	const created: { crossOrigin?: string; src: string; corsWhenRequested?: string }[] = [];
	vi.stubGlobal(
		"Image",
		class {
			crossOrigin?: string;
			corsWhenRequested?: string;
			onload?: () => void;
			onerror?: () => void;
			constructor() {
				created.push(this as unknown as (typeof created)[number]);
			}
			set src(_url: string) {
				this.corsWhenRequested = this.crossOrigin;
				queueMicrotask(() => (outcome === "load" ? this.onload?.() : this.onerror?.()));
			}
		},
	);
	return created;
}

it("loads the user's image in a way that lets the canvas be saved", async () => {
	const created = stubImage("load");
	const url = screenshotBackgroundLoadUrl("local:background-1.png", "/captures/a.png");
	expect(url).toBe("asset://localhost/%2Fcaptures%2Fbackground-1.png");
	expect(await loadScreenshotBackgroundImage(url)).toBe(created[0]);
	// Without CORS the asset protocol taints the canvas and toBlob throws a SecurityError.
	expect(created[0].corsWhenRequested).toBe("anonymous");
});

it("reports an unreadable image", async () => {
	stubImage("error");
	await expect(loadScreenshotBackgroundImage("broken.png")).rejects.toThrow(
		"Failed to load screenshot background",
	);
});

it("rejects local backgrounds outside the capture folder", () => {
	for (const src of ["local:../secret.png", "local:/etc/passwd"]) {
		expect(() => screenshotBackgroundLoadUrl(src, "/captures/a.png")).toThrow();
	}
});
