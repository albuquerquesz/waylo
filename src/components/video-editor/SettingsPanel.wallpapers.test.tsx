import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "../../contexts/I18nContext";
import {
	DEFAULT_WALLPAPER_PATH,
	getWallpaperThumbnailPath,
	PHOTO_WALLPAPERS,
	photoPath,
	TEXTURE_FAMILIES,
	texturePath,
} from "../../lib/wallpapers";
import { renderButtons } from "../../test/renderButtons";
import { EDITOR_PREFERENCES_STORAGE_KEY } from "./editorPreferences";
import { SettingsPanel } from "./SettingsPanel";

vi.mock("@/contexts/ThemeContext", () => ({
	useTheme: () => ({ preference: "dark", setPreference: () => undefined }),
}));

const USER_IMAGE = "data:image/jpeg;base64,dXNlcg==";
const TEXTURES = TEXTURE_FAMILIES.flatMap(({ textures }) => textures.map(texturePath));
const PHOTOS = PHOTO_WALLPAPERS.map(({ id }) => photoPath(id));

beforeEach(() => {
	const stored: Record<string, string> = {
		[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({ customWallpapers: [USER_IMAGE] }),
	};
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => stored[key] ?? null,
		setItem: () => undefined,
	});
});
afterEach(() => vi.unstubAllGlobals());

function renderPanel(selected: string) {
	const onWallpaperChange = vi.fn();
	const { html, buttons } = renderButtons(
		<I18nProvider>
			<SettingsPanel
				panelMode="background"
				selected={selected}
				onWallpaperChange={onWallpaperChange}
			/>
		</I18nProvider>,
	);
	const sources = Array.from(html.matchAll(/<img[^>]* src="([^"]+)"/g), ([, src]) => src);
	return { sources, buttons, onWallpaperChange };
}

it.each([
	["textures", DEFAULT_WALLPAPER_PATH, TEXTURES],
	["images", PHOTOS[0], PHOTOS],
])("fills the %s tab with thumbnails and never with full-size files", (_tab, selected, paths) => {
	expect(renderPanel(selected).sources).toEqual(paths.map(getWallpaperThumbnailPath));
});

it("applies the full-size wallpaper of the clicked tile", () => {
	const { buttons, onWallpaperChange } = renderPanel(DEFAULT_WALLPAPER_PATH);
	buttons.find((button) => button.title === "Liquid 2")?.onClick?.({} as never);
	expect(onWallpaperChange.mock.calls).toEqual([["/wallpapers/texture-abyss.webp"]]);
});
