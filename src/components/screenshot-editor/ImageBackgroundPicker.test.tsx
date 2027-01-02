import { expect, it, vi } from "vitest";
import { I18nProvider } from "../../contexts/I18nContext";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { renderButtons } from "../../test/renderButtons";
import { ImageBackgroundPicker } from "./ImageBackgroundPicker";
import {
	createScreenshotHistory,
	type ScreenshotHistoryAction,
	screenshotHistoryReducer,
} from "./screenshotHistory";

vi.mock("../ui/popover", () => {
	const Passthrough = ({ children }: { children: React.ReactNode }) => children;
	return { Popover: Passthrough, PopoverTrigger: Passthrough, PopoverContent: Passthrough };
});

type Background = ScreenshotDocument["frame"]["background"];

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
				<ImageBackgroundPicker
					background={background()}
					dispatch={dispatch}
					imagePath="/captures/a.png"
					sidecarPath="/captures/a.waylo.json"
				/>
			</I18nProvider>,
		)
			.buttons.find((button) => button.title === title)
			?.onClick?.({} as never);
	const choose = (next: Background) =>
		dispatch({
			type: "commit",
			update: (document) => ({ ...document, frame: { ...document.frame, background: next } }),
		});
	return { background, pick, choose, undo: () => dispatch({ type: "undo" }) };
}

const wallpaper10 = { kind: "image", src: "/wallpapers/wallpaper10.jpg" };
const energy19 = { kind: "image", src: "/wallpapers/energy-19.jpg" };

it.each<[string, Background]>([
	["a color", { kind: "solid", color: "#ff0000" }],
	["a gradient", { kind: "gradient", from: "#000000", to: "#ffffff", angle: 90 }],
])("does not let an image picked before %s replace it", async (_name, next) => {
	const editor = createEditor();
	editor.pick("Wallpaper 10");
	expect(editor.background()).toEqual(wallpaper10);
	editor.choose(next);
	await new Promise((resolve) => setTimeout(resolve));
	expect(editor.background()).toEqual(next);
});

it("keeps the last of several images and undoes them one by one", async () => {
	const editor = createEditor();
	editor.pick("Wallpaper 10");
	editor.pick("Energy 19");
	expect(editor.background()).toEqual(energy19);
	editor.undo();
	await new Promise((resolve) => setTimeout(resolve));
	expect(editor.background()).toEqual(wallpaper10);
	editor.undo();
	expect(editor.background()).toEqual({ kind: "solid", color: "#202124" });
});
