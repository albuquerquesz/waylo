// @vitest-environment happy-dom
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { BACKGROUND_BASE_COLOR } from "@/lib/cssGradient";
import { VideoBackdrop } from "./VideoBackdrop";

vi.mock("@/components/backgrounds/BackdropImage", () => ({
	BackdropImage: ({ url, base }: { url: string; base?: string }) => (
		<i data-url={url} data-base={base} />
	),
}));

const render = (kind: "image" | "style", value: string) =>
	renderToStaticMarkup(
		<VideoBackdrop kind={kind} value={value} blur={0} videoRef={createRef()} />,
	);

it("shows transparent backgrounds over the color used by the exports", () => {
	const gradient = "linear-gradient(90deg, rgba(235,230,44,0.55), #fc980f)";
	expect(render("style", gradient)).toContain(`${gradient}, ${BACKGROUND_BASE_COLOR}`);
	expect(render("image", "a.png")).toContain(`data-base="${BACKGROUND_BASE_COLOR}"`);
});

it("keeps solid colors as they are", () => {
	expect(render("style", "#123456")).toContain("background:#123456;");
});
