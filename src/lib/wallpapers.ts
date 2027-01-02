export interface BuiltInWallpaper {
	id: string;
	label: string;
	relativePath: string;
	publicPath: string;
}

export interface WallpaperTile {
	key: string;
	label: string;
	value: string;
	previewUrl: string;
}

const IMAGE_FILE_PATTERN = /\.(avif|gif|jpe?g|png|svg|webp)$/i;
const VIDEO_FILE_PATTERN = /\.(avi|m4v|mkv|mov|mp4|webm)$/i;

export const BUILT_IN_WALLPAPERS: BuiltInWallpaper[] = [
	createWallpaperEntry("waylo-light.jpg", "Waylo Light"),
	createWallpaperEntry("waylo-dark.jpg", "Waylo Dark"),
	createWallpaperEntry("midnight-8.jpg", "Midnight 8"),
	createWallpaperEntry("glassmorphism-3.jpg", "Glassmorphism 3"),
	createWallpaperEntry("glassmorphism-4.jpg", "Glassmorphism 4"),
	createWallpaperEntry("energy-19.jpg", "Energy 19"),
	createWallpaperEntry("wallpaper3.jpg", "Wallpaper 3"),
	createWallpaperEntry("wallpaper4.jpg", "Wallpaper 4"),
	createWallpaperEntry("cityscape.jpg", "Cityscape"),
	createWallpaperEntry("levels.jpg", "Levels"),
	createWallpaperEntry("wallpaper10.jpg", "Wallpaper 10"),
	createWallpaperEntry("iridescent-9.jpg", "Iridescent 9"),
	createWallpaperEntry("energy-17.jpg", "Energy 17"),
	createWallpaperEntry("wispysky.mp4", "Wispy Sky"),
];

export const WALLPAPER_PATHS = BUILT_IN_WALLPAPERS.map((wallpaper) => wallpaper.publicPath);
export const WALLPAPER_RELATIVE_PATHS = BUILT_IN_WALLPAPERS.map(
	(wallpaper) => wallpaper.relativePath,
);
export const DEFAULT_WALLPAPER_PATH = "/wallpapers/waylo-light.jpg";
export const DEFAULT_WALLPAPER_RELATIVE_PATH = "wallpapers/waylo-light.jpg";

const REMOVED_WALLPAPER_PATTERN =
	/^\/wallpapers\/(?:tahoe|sequoia|sonoma|ventura|ipad)[^/]*\.jpg(?:[?#].*)?$/;

/** Maps a saved value that points to a no longer bundled wallpaper to its replacement. */
export function migrateRemovedWallpaper(value: string): string {
	if (!REMOVED_WALLPAPER_PATTERN.test(value)) {
		return value;
	}

	return /dark|evening/.test(value) ? "/wallpapers/waylo-dark.jpg" : DEFAULT_WALLPAPER_PATH;
}

/**
 * Pre-scaled picker tile (scripts/build-wallpaper-thumbs.sh) of a bundled image wallpaper.
 * Decoding the full-size files just to fill a grid stalls the editors.
 */
export function getWallpaperThumbnailPath(publicPath: string): string | null {
	const match = publicPath.match(/^\/wallpapers\/([^/]+)\.[^./]+$/);
	if (!match || isVideoWallpaperSource(publicPath)) return null;
	return `/wallpapers/thumbs/${match[1]}.webp`;
}

export function getImageWallpaperTiles(wallpapers: BuiltInWallpaper[]): WallpaperTile[] {
	return wallpapers.flatMap(({ id, label, publicPath }) => {
		const previewUrl = getWallpaperThumbnailPath(publicPath);
		return previewUrl ? [{ key: `builtin/${id}`, label, value: publicPath, previewUrl }] : [];
	});
}

function safeDecodeFileName(fileName: string) {
	try {
		return decodeURIComponent(fileName);
	} catch {
		return fileName;
	}
}

function getBundledWallpaperFileName(value: string) {
	if (!value.startsWith("/wallpapers/")) {
		return null;
	}

	const normalizedValue = value.split(/[?#]/)[0] ?? value;
	const fileName = normalizedValue.split("/").filter(Boolean).pop();
	return fileName ? safeDecodeFileName(fileName) : null;
}

export async function resolveAvailableWallpaperPath(wallpaper: string): Promise<string> {
	const bundledFileName = getBundledWallpaperFileName(wallpaper);
	if (!bundledFileName || typeof window === "undefined" || !window.wayloAPI?.listAssetDirectory) {
		return wallpaper;
	}

	try {
		const result = await window.wayloAPI.listAssetDirectory("wallpapers");
		if (!result.success || !result.files?.length) {
			return wallpaper;
		}

		return result.files.includes(bundledFileName) ? wallpaper : DEFAULT_WALLPAPER_PATH;
	} catch {
		return wallpaper;
	}
}

export function isVideoWallpaperSource(value: string): boolean {
	if (!value) {
		return false;
	}

	const normalizedValue = value.split("?")[0]?.toLowerCase() ?? value.toLowerCase();
	return VIDEO_FILE_PATTERN.test(normalizedValue);
}

function toWallpaperId(fileName: string) {
	return fileName
		.replace(/\.[^.]+$/, "")
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

function toWallpaperLabel(fileName: string) {
	const baseName = fileName.replace(/\.[^.]+$/, "").trim();
	if (!baseName) {
		return "Wallpaper";
	}

	return baseName
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ")
		.replace(/\b\w/g, (match) => match.toUpperCase());
}

function createWallpaperEntry(
	fileName: string,
	label = toWallpaperLabel(fileName),
): BuiltInWallpaper {
	const encodedFileName = encodeURIComponent(fileName);
	return {
		id: toWallpaperId(fileName) || `wallpaper-${encodedFileName.toLowerCase()}`,
		label,
		relativePath: `wallpapers/${fileName}`,
		publicPath: `/wallpapers/${encodedFileName}`,
	};
}

export async function getAvailableWallpapers(): Promise<BuiltInWallpaper[]> {
	const fallbackWallpapers = BUILT_IN_WALLPAPERS;

	if (typeof window === "undefined" || !window.wayloAPI?.listAssetDirectory) {
		return fallbackWallpapers;
	}

	try {
		const result = await window.wayloAPI.listAssetDirectory("wallpapers");
		if (!result.success || !result.files?.length) {
			return fallbackWallpapers;
		}

		const discoveredFiles = new Set(
			result.files.filter(
				(fileName) =>
					IMAGE_FILE_PATTERN.test(fileName) || VIDEO_FILE_PATTERN.test(fileName),
			),
		);

		if (discoveredFiles.size === 0) {
			return fallbackWallpapers;
		}

		const curatedWallpapers = fallbackWallpapers.filter((wallpaper) =>
			discoveredFiles.has(wallpaper.relativePath.replace(/^wallpapers\//, "")),
		);

		return curatedWallpapers.length > 0 ? curatedWallpapers : fallbackWallpapers;
	} catch {
		return fallbackWallpapers;
	}
}
