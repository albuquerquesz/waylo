import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BUILT_IN_WALLPAPERS,
	DEFAULT_WALLPAPER_PATH,
	DEFAULT_WALLPAPER_RELATIVE_PATH,
	getAvailableWallpapers,
	getImageWallpaperTiles,
	getWallpaperThumbnailPath,
	isVideoWallpaperSource,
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
		expect(BUILT_IN_WALLPAPERS).toHaveLength(14);
	});

	it("fills the picker grid with the pre-scaled thumbnails, never the full-size files", () => {
		const tiles = getImageWallpaperTiles(BUILT_IN_WALLPAPERS);
		const images = BUILT_IN_WALLPAPERS.filter((w) => !isVideoWallpaperSource(w.publicPath));

		expect(tiles.map((tile) => tile.value)).toEqual(images.map((w) => w.publicPath));
		for (const { previewUrl } of tiles) {
			expect(previewUrl).toMatch(/^\/wallpapers\/thumbs\/[^/]+\.webp$/);
			expect(existsSync(`public${previewUrl}`)).toBe(true);
		}
	});

	it("has no thumbnail for videos, custom files and thumbnails", () => {
		for (const source of [
			"/wallpapers/wispysky.mp4",
			"/home/user/photo.jpg",
			"data:image/jpeg;base64,AA",
			"/wallpapers/thumbs/waylo-dark.webp",
		]) {
			expect(getWallpaperThumbnailPath(source)).toBeNull();
		}
	});

	it("migrates removed wallpapers and keeps the others", () => {
		expect(migrateRemovedWallpaper("/wallpapers/sonoma-light.jpg")).toBe(
			DEFAULT_WALLPAPER_PATH,
		);
		expect(migrateRemovedWallpaper("/wallpapers/ventura-dark.jpg")).toBe(
			"/wallpapers/waylo-dark.jpg",
		);
		expect(migrateRemovedWallpaper("/wallpapers/levels.jpg")).toBe("/wallpapers/levels.jpg");
		expect(migrateRemovedWallpaper("#123456")).toBe("#123456");
	});

	it("preserves the curated order when asset discovery returns extra files", async () => {
		vi.stubGlobal("window", {
			wayloAPI: {
				listAssetDirectory: vi.fn(async () => ({
					success: true,
					files: [
						"wallpaper1.jpg",
						"energy-17.jpg",
						"midnight-8.jpg",
						"wallpaper4.jpg",
						"wispysky.mp4",
						"cityscape.jpg",
						"waylo-dark.jpg",
					],
				})),
			},
		});

		await expect(getAvailableWallpapers()).resolves.toEqual([
			BUILT_IN_WALLPAPERS[1],
			BUILT_IN_WALLPAPERS[2],
			BUILT_IN_WALLPAPERS[7],
			BUILT_IN_WALLPAPERS[8],
			BUILT_IN_WALLPAPERS[12],
			BUILT_IN_WALLPAPERS[13],
		]);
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
