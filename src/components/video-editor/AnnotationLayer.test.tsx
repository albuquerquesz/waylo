import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { COVER_COLOR } from "@/lib/obscureArea";
import { AnnotationLayer, PLAYING_COVER_LEAD_MS } from "./AnnotationLayer";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "./types";

vi.mock("react-rnd", () => ({
	Rnd: ({ children, position, size }: { children: unknown; position: object; size: object }) => (
		<div data-area={Object.values({ ...position, ...size }).join(" ")}>
			{children as string}
		</div>
	),
}));

const cover = {
	id: "cover",
	type: "blur",
	startMs: 1000,
	endMs: 2000,
	position: { x: 25, y: 50 },
	size: { width: 50, height: 10 },
	style: DEFAULT_ANNOTATION_STYLE,
	zIndex: 1,
} as AnnotationRegion;
const text: AnnotationRegion = { ...cover, id: "text", type: "text", content: "Hello" };

const render = (props: Partial<Parameters<typeof AnnotationLayer>[0]>) =>
	renderToStaticMarkup(
		<AnnotationLayer
			annotations={[cover, text]}
			selectedId={null}
			currentTimeMs={1500}
			recordingRect={{ x: 20, y: 10, width: 800, height: 400 }}
			camera={{ scale: 2, x: -5, y: -7 }}
			{...props}
		/>,
	);

describe("annotations over the preview", () => {
	it("are in the area of the video and follow the camera", () => {
		const markup = render({});
		expect(markup).toContain("matrix(2, 0, 0, 2, -5, -7)");
		expect(markup).toContain("left:20px;top:10px;width:800px;height:400px");
		expect(markup).toContain('data-area="200 200 400 40"');
		expect(markup).toContain("Hello");
	});

	it("show up at the time of the exported file", () => {
		const at = (currentTimeMs: number) => {
			const markup = render({ currentTimeMs });
			return [markup.includes(COVER_COLOR), markup.includes("Hello")];
		};
		expect(at(940)).toEqual([false, false]);
		expect(at(960)).toEqual([true, false]);
		expect(at(1000)).toEqual([true, true]);
		expect(at(2040)).toEqual([true, false]);
		expect(at(2060)).toEqual([false, false]);
	});

	it("cover ahead of time while playing, when the interface can be late", () => {
		const at = (currentTimeMs: number) => {
			const markup = render({ currentTimeMs, coverLeadMs: PLAYING_COVER_LEAD_MS });
			return [markup.includes(COVER_COLOR), markup.includes("Hello")];
		};
		expect(at(700)).toEqual([false, false]);
		expect(at(800)).toEqual([true, false]);
		expect(at(2060)).toEqual([false, false]);
	});

	it("leave the camera to who moves the video", () => {
		expect(render({ layerRef: () => undefined })).not.toContain("matrix");
	});

	it("do not pretend to cover out of their time when selected", () => {
		const markup = render({ currentTimeMs: 0, selectedId: "cover" });
		expect(markup).toContain("data-area");
		expect(markup).not.toContain(COVER_COLOR);
	});

	it("wait for the video to have a place", () => {
		expect(render({ recordingRect: { x: 0, y: 0, width: 0, height: 0 } })).toBe("");
	});
});
