import { expect, it } from "vitest";
import { I18nProvider } from "../../contexts/I18nContext";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { texturePath } from "../../lib/wallpapers";
import { renderButtons } from "../../test/renderButtons";
import { ScreenshotStylePanel } from "./ScreenshotStylePanel";
import type { ScreenshotBackground } from "./screenshotBackgrounds";
import {
	createScreenshotHistory,
	type ScreenshotHistoryAction,
	screenshotHistoryReducer,
} from "./screenshotHistory";

function createEditor() {
	let history = createScreenshotHistory({
		version: 1,
		source: { path: "a.png", width: 1, height: 1 },
		frame: {
			padding: 48,
			radius: 18,
			shadow: 24,
			background: { kind: "solid", color: "#202124" },
		},
		annotations: [],
	});
	const dispatch = (action: ScreenshotHistoryAction) => {
		history = screenshotHistoryReducer(history, action);
	};
	const background = () => history.current.frame.background;
	const pick = (title: string) =>
		renderButtons(
			<I18nProvider>
				<ScreenshotStylePanel
					frame={history.current.frame}
					dispatch={dispatch}
					imagePath="/captures/a.png"
					sidecarPath="/captures/a.waylo.json"
				/>
			</I18nProvider>,
		)
			.buttons.find((button) => button.title === title)
			?.onClick?.({} as never);
	const choose = (next: ScreenshotBackground) =>
		dispatch({
			type: "commit",
			update: (document) => ({ ...document, frame: { ...document.frame, background: next } }),
		});
	return { background, pick, choose, undo: () => dispatch({ type: "undo" }) };
}

const abyss = { kind: "image", src: texturePath("abyss") };
const venom = { kind: "image", src: texturePath("venom") };

it.each<[string, ScreenshotBackground]>([
	["a color", { kind: "solid", color: "#ff0000" }],
	["a gradient", { kind: "gradient", from: "#000000", to: "#ffffff", angle: 90 }],
])("does not let a texture picked before %s replace it", async (_name, next) => {
	const editor = createEditor();
	editor.pick("Liquid 2");
	expect(editor.background()).toEqual(abyss);
	editor.choose(next);
	await new Promise((resolve) => setTimeout(resolve));
	expect(editor.background()).toEqual(next);
});

it("keeps the last of several textures and undoes them one by one", async () => {
	const editor = createEditor();
	editor.pick("Liquid 2");
	editor.pick("Liquid 3");
	expect(editor.background()).toEqual(venom);
	editor.undo();
	await new Promise((resolve) => setTimeout(resolve));
	expect(editor.background()).toEqual(abyss);
	editor.undo();
	expect(editor.background()).toEqual({ kind: "solid", color: "#202124" });
});
