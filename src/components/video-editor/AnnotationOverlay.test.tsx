import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { COVER_COLOR } from "@/lib/obscureArea";
import { AnnotationOverlay } from "./AnnotationOverlay";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "./types";

vi.mock("react-rnd", () => ({
	Rnd: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const COVER: AnnotationRegion = {
	id: "annotation-1",
	startMs: 0,
	endMs: 1000,
	type: "blur",
	content: "",
	position: { x: 25, y: 40 },
	size: { width: 50, height: 20 },
	style: { ...DEFAULT_ANNOTATION_STYLE, borderRadius: 8 },
	zIndex: 1,
};

function render(annotation: AnnotationRegion) {
	return renderToStaticMarkup(
		<AnnotationOverlay
			annotation={annotation}
			isSelected={false}
			containerWidth={100}
			containerHeight={50}
			recordingRect={{ x: 0, y: 0, width: 100, height: 50 }}
			sceneTransform={{ scale: 1, x: 0, y: 0 }}
			onPositionChange={vi.fn()}
			onSizeChange={vi.fn()}
			onClick={vi.fn()}
			zIndex={1}
			isSelectedBoost={false}
		/>,
	);
}

describe("covered area in the preview", () => {
	it("is a solid color with straight corners, as in the exported file", () => {
		expect(render(COVER)).toContain(
			`<div class="h-full w-full" style="background-color:${COVER_COLOR}">`,
		);
		expect(render({ ...COVER, blurColor: "#ffffff" })).toContain("background-color:#ffffff");
	});
});
