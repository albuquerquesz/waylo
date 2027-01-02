const VIDEO_FILE_PATTERN = /\.(avi|m4v|mkv|mov|mp4|webm)$/i;

/** Generated textures, four per family (scripts/backgrounds). */
export const TEXTURE_FAMILIES = [
	{ id: "liquid", textures: ["ember", "abyss", "venom", "nebula"] },
	{ id: "ascii", textures: ["signal", "terminal", "blood", "cobalt"] },
	{ id: "glass", textures: ["dusk", "lagoon", "orchid", "tangerine"] },
	{ id: "chrome", textures: ["mercury", "holo", "gold", "gunmetal"] },
	{ id: "silk", textures: ["onyx", "wine", "ultramarine", "pearl"] },
	{ id: "halftone", textures: ["riso", "newsprint", "acid", "bubblegum"] },
	{ id: "halo", textures: ["sunrise", "eclipse", "moonrise", "peach"] },
	{ id: "ray", textures: ["solar", "plasma", "glacier", "aurora"] },
	{ id: "crystal", textures: ["amber", "sapphire", "emerald", "rose"] },
	{ id: "landscape", textures: ["meadow", "prairie", "goldenhour", "moonlight"] },
	{ id: "flow", textures: ["tide", "current", "ribbon", "coral"] },
	{ id: "cosmos", textures: ["horizon", "crescent", "polaris", "orbit"] },
] as const;

/**
 * Photos with a documented source and license; see ATTRIBUTIONS.md. Licenses that require credit set
 * `showCredit`, which keeps it in view below the photo.
 */
export const PHOTO_WALLPAPERS = [
	{ id: "matterhorn", credit: "Sam Ferrara · CC0", showCredit: false },
	{ id: "dunes", credit: "Lionello DelPiccolo · CC0", showCredit: false },
	{ id: "milky-way", credit: "Jakub Gorajek · CC0", showCredit: false },
	{ id: "misty-peak", credit: "Slawek K · CC0", showCredit: false },
	{ id: "snowy-range", credit: "Barbara Xia · CC0", showCredit: false },
	{ id: "fjord", credit: "Colton Brown · CC0", showCredit: false },
	{
		id: "cosmic-cliffs",
		credit: "NASA, ESA, CSA, and STScI · CC BY 4.0",
		showCredit: true,
	},
] as const;

export const texturePath = (id: string) => `/wallpapers/texture-${id}.webp`;
export const photoPath = (id: string) => `/wallpapers/photo-${id}.webp`;

export const DEFAULT_WALLPAPER_PATH = "/wallpapers/waylo-light.jpg";
export const DEFAULT_WALLPAPER_RELATIVE_PATH = "wallpapers/waylo-light.jpg";

/** Soft color blends that CSS gradients cannot express, listed with the gradients. */
export const BLEND_WALLPAPER_PATHS = [DEFAULT_WALLPAPER_PATH, "/wallpapers/waylo-dark.jpg"];

export const WALLPAPER_PATHS: string[] = [
	...BLEND_WALLPAPER_PATHS,
	...TEXTURE_FAMILIES.flatMap(({ textures }) => textures.map(texturePath)),
	...PHOTO_WALLPAPERS.map(({ id }) => photoPath(id)),
];

/** Wallpapers bundled by earlier versions and the closest current one. */
const REMOVED_WALLPAPERS: Record<string, string> = {
	bluerays: texturePath("ultramarine"),
	cherrypop: texturePath("holo"),
	cityscape: photoPath("misty-peak"),
	"energy-17": texturePath("coral"),
	"energy-19": texturePath("tide"),
	farmvalley: texturePath("prairie"),
	"glassmorphism-3": texturePath("holo"),
	"glassmorphism-4": texturePath("ribbon"),
	"ipad-17-dark": texturePath("dusk"),
	"ipad-17-light": texturePath("dusk"),
	"iridescent-9": texturePath("pearl"),
	lemonade: texturePath("venom"),
	levels: texturePath("pearl"),
	luisdelrio: texturePath("meadow"),
	"midnight-8": texturePath("onyx"),
	mountaintrees: photoPath("fjord"),
	"sequoia-blue": texturePath("lagoon"),
	"sequoia-blue-orange": texturePath("tide"),
	"sonoma-clouds": photoPath("misty-peak"),
	"sonoma-dark": texturePath("aurora"),
	"sonoma-evening": texturePath("prairie"),
	"sonoma-horizon": texturePath("prairie"),
	"sonoma-light": texturePath("meadow"),
	"tahoe-dark": texturePath("ultramarine"),
	"tahoe-light": texturePath("current"),
	ventura: texturePath("tangerine"),
	"ventura-dark": texturePath("tangerine"),
	wallpaper1: texturePath("tangerine"),
	wallpaper2: texturePath("tide"),
	wallpaper3: texturePath("tangerine"),
	wallpaper4: texturePath("dusk"),
	wallpaper7: texturePath("dusk"),
	wallpaper9: texturePath("meadow"),
	wallpaper10: texturePath("orchid"),
	wallpaper11: texturePath("tide"),
	wallpaper12: texturePath("lagoon"),
	wallpaper13: photoPath("fjord"),
	wallpaper15: photoPath("snowy-range"),
	wallpaper5: texturePath("riso"),
	wallpaper6: texturePath("tangerine"),
	wallpaper8: texturePath("orchid"),
	wallpaper14: texturePath("riso"),
	wallpaper16: texturePath("coral"),
	wallpaper17: texturePath("coral"),
	wallpaper18: texturePath("meadow"),
	wallpaper19: texturePath("meadow"),
	wallpaper20: texturePath("coral"),
	wallpaper21: texturePath("coral"),
	wallpaper22: texturePath("nebula"),
	wallpaper23: texturePath("meadow"),
	"waylo-dawn": texturePath("peach"),
	"waylo-ember": texturePath("tangerine"),
	"waylo-forest": texturePath("aurora"),
	"waylo-midnight": texturePath("onyx"),
	"waylo-mint": texturePath("lagoon"),
	"waylo-ocean": texturePath("glacier"),
	"waylo-rose": texturePath("peach"),
	"waylo-sand": texturePath("pearl"),
	"waylo-slate": texturePath("gunmetal"),
	"waylo-violet": texturePath("plasma"),
	wispysky: photoPath("snowy-range"),
};

/** Maps a saved value that points to a no longer bundled wallpaper to its replacement. */
export function migrateRemovedWallpaper(value: string): string {
	// Stored preferences can hold anything; whoever reads them validates the type afterwards.
	if (typeof value !== "string") return value;
	const name = value.match(/^\/wallpapers\/([^/?#]+)\.(?:jpe?g|png|mp4)(?:[?#].*)?$/)?.[1];
	return (name && REMOVED_WALLPAPERS[name]) || value;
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
