import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "../../contexts/I18nContext";
import { BUILT_IN_WALLPAPERS, isVideoWallpaperSource } from "../../lib/wallpapers";
import { renderButtons } from "../../test/renderButtons";
import { EDITOR_PREFERENCES_STORAGE_KEY } from "./editorPreferences";
import { SettingsPanel } from "./SettingsPanel";

vi.mock("@/contexts/ThemeContext", () => ({
	useTheme: () => ({ preference: "dark", setPreference: () => undefined }),
}));

const USER_IMAGE = "data:image/jpeg;base64,dXNlcg==";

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

function renderImageTab() {
	const onWallpaperChange = vi.fn();
	const { html, buttons } = renderButtons(
		<I18nProvider>
			<SettingsPanel
				panelMode="background"
				selected="/wallpapers/waylo-light.jpg"
				onWallpaperChange={onWallpaperChange}
			/>
		</I18nProvider>,
	);
	const sources = Array.from(html.matchAll(/<img[^>]* src="([^"]+)"/g), ([, src]) => src);
	return { sources, buttons, onWallpaperChange };
}

it("fills the image tab with thumbnails and never with full-size files", () => {
	const images = BUILT_IN_WALLPAPERS.filter((item) => !isVideoWallpaperSource(item.publicPath));
	expect(renderImageTab().sources).toEqual(
		images.map(({ id }) => `/wallpapers/thumbs/${id}.webp`),
	);
});

it("applies the full-size wallpaper of the clicked tile", () => {
	const { buttons, onWallpaperChange } = renderImageTab();
	buttons.find((button) => button.title === "Wallpaper 10")?.onClick?.({} as never);
	expect(onWallpaperChange.mock.calls).toEqual([["/wallpapers/wallpaper10.jpg"]]);
});
