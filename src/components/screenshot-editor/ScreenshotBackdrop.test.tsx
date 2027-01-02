import { type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ScreenshotBackdrop } from "./ScreenshotBackdrop";

vi.mock("../backgrounds/BackdropImage", () => ({
	BackdropImage: ({ url, base }: { url: string; base?: string }) => (
		<i data-url={url} data-base={base} />
	),
}));

const render = (background: ComponentProps<typeof ScreenshotBackdrop>["background"]) =>
	renderToStaticMarkup(
		<ScreenshotBackdrop
			background={background}
			imagePath="/captures/a.png"
			onError={() => undefined}
		/>,
	);
const image = { kind: "image", src: "/wallpapers/wallpaper10.jpg" } as const;

it("keeps the color layer away from the edges of an image", () => {
	// At the same size, its edge shows as a dark line when the preview has a fractional size.
	expect(render(image)).toContain("inset-0.5");
	expect(render({ kind: "solid", color: "#ff0000" })).not.toContain("inset-0.5");
});

it("paints the base of the export under a transparent image", () => {
	expect(render(image)).toContain('data-base="#202124"');
});
