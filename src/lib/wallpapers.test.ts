import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_WALLPAPER_PATH,
	DEFAULT_WALLPAPER_RELATIVE_PATH,
	getWallpaperThumbnailPath,
	isVideoWallpaperSource,
	migrateRemovedWallpaper,
	resolveAvailableWallpaperPath,
	TEXTURE_FAMILIES,
	WALLPAPER_PATHS,
} from "./wallpapers";

/** Every wallpaper bundled by a previous version or by the gradients of PR #27. */
const REMOVED_FILES = [
	"bluerays.jpeg",
	"cherrypop.jpg",
	"cityscape.jpg",
	"energy-17.jpg",
	"energy-19.jpg",
	"farmvalley.jpg",
	"glassmorphism-3.jpg",
	"glassmorphism-4.jpg",
	"ipad-17-dark.jpg",
	"ipad-17-light.jpg",
	"iridescent-9.jpg",
	"lemonade.jpeg",
	"levels.jpg",
	"luisdelrio.jpg",
	"midnight-8.jpg",
	"mountaintrees.jpg",
	"sequoia-blue-orange.jpg",
	"sequoia-blue.jpg",
	"sonoma-clouds.jpg",
	"sonoma-dark.jpg",
	"sonoma-evening.jpg",
	"sonoma-horizon.jpg",
	"sonoma-light.jpg",
	"tahoe-dark.jpg",
	"tahoe-light.jpg",
	"ventura-dark.jpg",
	"ventura.jpg",
	"wallpaper1.jpg",
	"wallpaper1.png",
	"wallpaper10.jpg",
	"wallpaper11.jpg",
	"wallpaper12.jpg",
	"wallpaper13.jpg",
	"wallpaper14.jpg",
	"wallpaper15.jpg",
	"wallpaper16.jpg",
	"wallpaper17.jpg",
	"wallpaper18.jpg",
	"wallpaper19.jpg",
	"wallpaper2.jpg",
	"wallpaper20.jpg",
	"wallpaper21.jpg",
	"wallpaper22.jpg",
	"wallpaper23.jpg",
	"wallpaper3.jpg",
	"wallpaper4.jpg",
	"wallpaper5.jpg",
	"wallpaper6.jpg",
	"wallpaper7.jpg",
	"wallpaper8.jpg",
	"wallpaper9.jpg",
	"waylo-dawn.jpg",
	"waylo-ember.jpg",
	"waylo-forest.jpg",
	"waylo-midnight.jpg",
	"waylo-mint.jpg",
	"waylo-ocean.jpg",
	"waylo-rose.jpg",
	"waylo-sand.jpg",
	"waylo-slate.jpg",
	"waylo-violet.jpg",
	"wispysky.mp4",
];

describe("wallpapers", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("bundles every listed wallpaper with its thumbnail and nothing else", () => {
		const names = (folder: string) =>
			readdirSync(folder, { withFileTypes: true })
				.filter((entry) => entry.isFile())
				.map((entry) => entry.name)
				.sort();
		expect(names("public/wallpapers")).toEqual(
			WALLPAPER_PATHS.map((path) => path.replace("/wallpapers/", "")).sort(),
		);
		expect(
			names("public/wallpapers/thumbs").map((name) => `/wallpapers/thumbs/${name}`),
		).toEqual(WALLPAPER_PATHS.map(getWallpaperThumbnailPath).sort());
	});

	it("has 12 families of 4 textures matching the generator", () => {
		const generated: { id: string; family: string }[] = JSON.parse(
			readFileSync("scripts/backgrounds/textures.json", "utf8"),
		);
		expect(
			TEXTURE_FAMILIES.flatMap(({ id, textures }) =>
				textures.map((texture) => ({ id: texture, family: id })),
			),
		).toEqual(generated.map(({ id, family }) => ({ id, family })));
		expect(TEXTURE_FAMILIES.map(({ textures }) => textures.length)).toEqual(Array(12).fill(4));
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

	it.each(REMOVED_FILES)("migrates the removed %s to a bundled wallpaper", (fileName) => {
		expect(WALLPAPER_PATHS).toContain(migrateRemovedWallpaper(`/wallpapers/${fileName}`));
	});

	it("keeps values that do not point to a removed wallpaper", () => {
		for (const value of [
			...WALLPAPER_PATHS,
			"#123456",
			"linear-gradient(90deg, #000000, #ffffff)",
			"/home/user/wallpapers/levels.jpg",
			"/home/user/wispysky.mp4",
			"data:image/jpeg;base64,AA",
		]) {
			expect(migrateRemovedWallpaper(value)).toBe(value);
		}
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
