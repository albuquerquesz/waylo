import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnotationRegion } from "@/components/video-editor/types";
import { obscureArea } from "@/lib/obscureArea";
import { isAnnotationActive, renderAnnotations } from "./annotationRenderer";

vi.mock("@/lib/obscureArea", () => ({ obscureArea: vi.fn() }));

const COVER: AnnotationRegion = {
	id: "annotation-1",
	startMs: 500,
	endMs: 1500,
	type: "blur",
	content: "",
	position: { x: 25, y: 40 },
	size: { width: 50, height: 20 },
	style: {
		color: "#ffffff",
		backgroundColor: "transparent",
		fontSize: 24,
		fontFamily: "Inter",
		fontWeight: "normal",
		fontStyle: "normal",
		textDecoration: "none",
		textAlign: "center",
		borderRadius: 8,
	},
	zIndex: 1,
};
const canvas = { width: 1000, height: 500 };
const context = { canvas } as unknown as CanvasRenderingContext2D;

describe("covered areas", () => {
	beforeEach(() => vi.mocked(obscureArea).mockClear());

	it("hides the annotated area, following the zoom", async () => {
		const zoom = { scale: 2, x: -500, y: -250 };
		const annotation = { ...COVER, blurColor: "#ffffff" };
		await renderAnnotations(context, [annotation], 1000, 500, 1000, 1, undefined, zoom);
		const area = { x: 0, y: 150, width: 1000, height: 200 };
		expect(obscureArea).toHaveBeenCalledWith(context, area, "#ffffff");
	});

	it("covers the frames next to its ends", async () => {
		for (const timeMs of [467, 499.9999, 1500.0001, 1533]) {
			vi.mocked(obscureArea).mockClear();
			await renderAnnotations(context, [COVER], 1000, 500, timeMs);
			expect(obscureArea).toHaveBeenCalledOnce();
		}
		expect(isAnnotationActive(COVER, 400)).toBe(false);
		expect(isAnnotationActive({ ...COVER, type: "text" }, 499)).toBe(false);
	});
});
