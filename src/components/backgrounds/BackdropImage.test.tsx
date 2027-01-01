import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { VideoBackdrop } from "../video-editor/VideoBackdrop";
import { createBackdropLoader } from "./backdropLoader";

vi.mock("./backdropLoader", () => ({
	createBackdropLoader: vi.fn(() => ({ show: () => undefined, cancel: () => undefined })),
}));
beforeEach(() => {
	vi.mocked(createBackdropLoader).mockClear();
	// Layout effects do nothing here, and React warns about it.
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const WALLPAPER = "/wallpapers/wallpaper10.jpg";
const renderVideo = (kind: "image" | "style", value: string, blur: number) =>
	renderToStaticMarkup(
		<VideoBackdrop kind={kind} value={value} blur={blur} videoRef={{ current: null }} />,
	);

it("previews a reduced copy of the image in the video editor", () => {
	const html = renderVideo("image", WALLPAPER, 0);
	expect(vi.mocked(createBackdropLoader).mock.calls[0][0].maxEdge).toBeLessThanOrEqual(2560);
	expect(html).not.toContain(WALLPAPER);
});

it("blurs images in a canvas of their own, without a CSS filter", () => {
	const canvases = (html: string) => html.match(/<canvas/g)?.length;
	expect(canvases(renderVideo("image", WALLPAPER, 0))).toBe(1);
	expect(canvases(renderVideo("image", WALLPAPER, 4))).toBe(2);
	expect(renderVideo("image", WALLPAPER, 4)).not.toContain("blur(");
	expect(renderVideo("style", "#ff0000", 4)).toContain("blur(4px)");
});
