import { afterEach, expect, it, vi } from "vitest";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import {
	backgroundFromValue,
	backgroundToValue,
	loadScreenshotBackgroundImage,
	migrateScreenshotBackground,
	type ScreenshotBackground,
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

const capture = (background: ScreenshotBackground): ScreenshotDocument => ({
	version: 1,
	source: { path: "capture.png", width: 200, height: 100 },
	frame: { padding: 31, radius: 7, shadow: 12, background, tilt: { x: 1, y: 2, z: 3 } },
	annotations: [{ id: "a", type: "arrow", x: 1, y: 2, width: 30, height: 40 }],
	export: { width: 1920 },
});

it.each<ScreenshotBackground>([
	{ kind: "solid", color: "#202124" },
	{ kind: "gradient", from: "#2563eb", to: "#9333ea", angle: 135 },
	{ kind: "image", src: "/wallpapers/texture-onyx.webp" },
	{ kind: "image", src: "local:background-1.png" },
])("keeps $kind backgrounds when they go through the gallery", (background) => {
	expect(backgroundFromValue(backgroundToValue(background))).toEqual(background);
});

it("migrates a removed wallpaper and keeps the rest of the capture", () => {
	const saved = capture({ kind: "image", src: "/wallpapers/midnight-8.jpg" });
	expect(migrateScreenshotBackground(saved)).toEqual(
		capture({ kind: "image", src: "/wallpapers/texture-onyx.webp" }),
	);
	expect(saved.frame.background).toEqual({ kind: "image", src: "/wallpapers/midnight-8.jpg" });
});

it("returns the same document when there is nothing to migrate", () => {
	for (const background of [
		{ kind: "solid", color: "#123456" },
		{ kind: "image", src: "local:background-1.png" },
		{ kind: "image", src: "/wallpapers/waylo-dark.jpg" },
	] satisfies ScreenshotBackground[]) {
		const saved = capture(background);
		expect(migrateScreenshotBackground(saved)).toBe(saved);
	}
});

it("rejects local backgrounds outside the capture folder", () => {
	for (const src of ["local:../secret.png", "local:/etc/passwd"]) {
		expect(() => screenshotBackgroundLoadUrl(src, "/captures/a.png")).toThrow();
	}
});
