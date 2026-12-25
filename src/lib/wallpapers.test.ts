import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BUILT_IN_WALLPAPERS,
	DEFAULT_WALLPAPER_PATH,
	DEFAULT_WALLPAPER_RELATIVE_PATH,
	getAvailableWallpapers,
	migrateRemovedWallpaper,
	resolveAvailableWallpaperPath,
} from "./wallpapers";

describe("wallpapers", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("keeps the curated wallpaper list and default path aligned", () => {
		expect(DEFAULT_WALLPAPER_PATH).toBe("/wallpapers/waylo-light.jpg");
		expect(DEFAULT_WALLPAPER_RELATIVE_PATH).toBe("wallpapers/waylo-light.jpg");
		expect(BUILT_IN_WALLPAPERS.at(0)?.publicPath).toBe(DEFAULT_WALLPAPER_PATH);
		expect(BUILT_IN_WALLPAPERS.at(1)?.publicPath).toBe("/wallpapers/waylo-dark.jpg");
		expect(BUILT_IN_WALLPAPERS).toHaveLength(12);
	});

	it("migrates removed wallpapers and keeps the others", () => {
		expect(migrateRemovedWallpaper("/wallpapers/sonoma-light.jpg")).toBe(
			DEFAULT_WALLPAPER_PATH,
		);
		expect(migrateRemovedWallpaper("/wallpapers/ventura-dark.jpg")).toBe(
			"/wallpapers/waylo-dark.jpg",
		);
		for (const removed of ["levels.jpg", "wallpaper10.jpg", "lemonade.jpeg", "wispysky.mp4"]) {
			expect(migrateRemovedWallpaper(`/wallpapers/${removed}`)).toBe(DEFAULT_WALLPAPER_PATH);
		}
		for (const { publicPath } of BUILT_IN_WALLPAPERS) {
			expect(migrateRemovedWallpaper(publicPath)).toBe(publicPath);
		}
		expect(migrateRemovedWallpaper("#123456")).toBe("#123456");
	});

	it("preserves the curated order when asset discovery returns extra files", async () => {
		vi.stubGlobal("window", {
			wayloAPI: {
				listAssetDirectory: vi.fn(async () => ({
					success: true,
					files: ["extra.jpg", "waylo-ocean.jpg", "waylo-dark.jpg"],
				})),
			},
		});

		await expect(getAvailableWallpapers()).resolves.toEqual(
			BUILT_IN_WALLPAPERS.filter(({ id }) => id === "waylo-dark" || id === "waylo-ocean"),
		);
	});

	it("falls back to the default wallpaper when a bundled wallpaper is missing", async () => {
		vi.stubGlobal("window", {
			wayloAPI: {
				listAssetDirectory: vi.fn().mockResolvedValue({
					success: true,
					files: ["wallpaper2.jpg"],
				}),
			},
		});

		await expect(resolveAvailableWallpaperPath("/wallpapers/midnight-8.jpg")).resolves.toBe(
			DEFAULT_WALLPAPER_PATH,
		);
		await expect(resolveAvailableWallpaperPath("/wallpapers/wallpaper2.jpg")).resolves.toBe(
			"/wallpapers/wallpaper2.jpg",
		);
	});

	it("strips query strings and fragments before checking bundled wallpaper files", async () => {
		vi.stubGlobal("window", {
			wayloAPI: {
				listAssetDirectory: vi.fn().mockResolvedValue({
					success: true,
					files: ["wispysky.mp4"],
				}),
			},
		});

		await expect(resolveAvailableWallpaperPath("/wallpapers/wispysky.mp4#t=0.1")).resolves.toBe(
			"/wallpapers/wispysky.mp4#t=0.1",
		);
	});

	it("preserves non-bundled wallpaper values", async () => {
		await expect(resolveAvailableWallpaperPath("#123456")).resolves.toBe("#123456");
		await expect(resolveAvailableWallpaperPath("data:image/png;base64,abc")).resolves.toBe(
			"data:image/png;base64,abc",
		);
	});
});
