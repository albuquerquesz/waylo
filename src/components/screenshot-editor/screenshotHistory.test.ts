import { describe, expect, it } from "vitest";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { createScreenshotHistory, screenshotHistoryReducer } from "./screenshotHistory";

const document = (): ScreenshotDocument => ({
	version: 1,
	source: { path: "image.png", width: 100, height: 100 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations: [],
});

describe("screenshotHistory", () => {
	it("records a drawing once and supports undo and redo", () => {
		const initial = document();
		const annotation: ScreenshotDocument["annotations"][number] = {
			id: "rectangle-1",
			type: "rectangle",
			x: 5,
			y: 5,
			width: 30,
			height: 20,
			color: "#ff3b30",
		};
		const drawn = screenshotHistoryReducer(createScreenshotHistory(initial), {
			type: "commit",
			update: (current) => ({
				...current,
				annotations: [...current.annotations, annotation],
			}),
		});
		expect(drawn.past).toHaveLength(1);
		expect(drawn.current.annotations).toEqual([annotation]);

		const undone = screenshotHistoryReducer(drawn, { type: "undo" });
		expect(undone.current.annotations).toEqual([]);
		expect(undone.future).toHaveLength(1);
		expect(screenshotHistoryReducer(undone, { type: "redo" }).current.annotations).toEqual([
			annotation,
		]);
	});

	it("groups a continuous padding change into one undo step", () => {
		let history = createScreenshotHistory(document());
		history = screenshotHistoryReducer(history, { type: "begin" });
		for (const padding of [60, 70, 80]) {
			history = screenshotHistoryReducer(history, {
				type: "preview",
				update: (current) => ({ ...current, frame: { ...current.frame, padding } }),
			});
		}
		history = screenshotHistoryReducer(history, { type: "finish" });
		expect(history.past).toHaveLength(1);
		expect(history.current.frame.padding).toBe(80);
		expect(screenshotHistoryReducer(history, { type: "undo" }).current.frame.padding).toBe(48);
	});

	it("resets history on image load and clears redo after a new edit", () => {
		const first = createScreenshotHistory(document());
		const changed = screenshotHistoryReducer(first, {
			type: "commit",
			update: (current) => ({ ...current, frame: { ...current.frame, padding: 64 } }),
		});
		const undone = screenshotHistoryReducer(changed, { type: "undo" });
		const newEdit = screenshotHistoryReducer(undone, {
			type: "commit",
			update: (current) => ({ ...current, frame: { ...current.frame, padding: 32 } }),
		});
		expect(newEdit.future).toEqual([]);
		const loaded = screenshotHistoryReducer(newEdit, { type: "load", document: document() });
		expect(loaded.past).toEqual([]);
		expect(loaded.future).toEqual([]);
	});
});
