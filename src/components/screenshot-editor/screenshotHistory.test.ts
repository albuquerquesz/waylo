import { describe, expect, it } from "vitest";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { blurControlSettings, DEFAULT_BLUR_SETTINGS, updateBlurAnnotation } from "./screenshotBlur";
import { createScreenshotHistory, screenshotHistoryReducer } from "./screenshotHistory";

const document = (): ScreenshotDocument => ({
	version: 1,
	source: { path: "image.png", width: 100, height: 100 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations: [],
});

describe("screenshotHistory", () => {
	it("commits a crop drag once and restores its position through undo and redo", () => {
		const initial = document();
		initial.frame.device = { model: "macbook", contentMode: "fill", panX: 0, panY: -1 };
		let history = screenshotHistoryReducer(createScreenshotHistory(initial), { type: "begin" });
		for (const panX of [0.1, 0.3, 0.7]) {
			history = screenshotHistoryReducer(history, {
				type: "preview",
				update: (current) => ({
					...current,
					frame: { ...current.frame, device: { ...current.frame.device!, panX } },
				}),
			});
		}
		history = screenshotHistoryReducer(history, { type: "finish" });
		expect(history.past).toHaveLength(1);
		const undone = screenshotHistoryReducer(history, { type: "undo" });
		expect(undone.current.frame.device?.panX).toBe(0);
		expect(screenshotHistoryReducer(undone, { type: "redo" }).current.frame.device?.panX).toBe(
			0.7,
		);
	});

	it("rolls back a cancelled drag without modifying undo or redo", () => {
		const initial = createScreenshotHistory(document());
		const edited = screenshotHistoryReducer(initial, {
			type: "commit",
			update: (current) => ({
				...current,
				frame: { ...current.frame, padding: 70 },
			}),
		});
		const undone = screenshotHistoryReducer(edited, { type: "undo" });
		const preview = screenshotHistoryReducer(undone, {
			type: "preview",
			update: (current) => ({
				...current,
				frame: { ...current.frame, padding: 90 },
			}),
		});
		const cancelled = screenshotHistoryReducer(preview, { type: "cancel" });
		expect(cancelled.current).toBe(undone.current);
		expect(cancelled.past).toBe(undone.past);
		expect(cancelled.future).toBe(undone.future);
		expect(cancelled.transactionStart).toBeNull();
		expect(screenshotHistoryReducer(cancelled, { type: "cancel" })).toBe(cancelled);
	});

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

	describe("blur level changes", () => {
		const withBlurs = (): ScreenshotDocument => ({
			...document(),
			annotations: [
				{
					id: "new",
					type: "blur",
					x: 4,
					y: 5,
					width: 30,
					height: 20,
					mode: "pixelate",
					strength: 12,
					shape: "rect",
				},
				{ id: "legacy", type: "blur", x: 1, y: 1, width: 9, height: 9 },
			],
		});

		it("records a whole slider drag as one undo step", () => {
			let history = screenshotHistoryReducer(createScreenshotHistory(withBlurs()), {
				type: "begin",
			});
			for (const strength of [8, 20, 500]) {
				history = screenshotHistoryReducer(history, {
					type: "preview",
					update: updateBlurAnnotation("new", { strength }),
				});
			}
			history = screenshotHistoryReducer(history, { type: "finish" });
			expect(history.past).toHaveLength(1);
			expect(history.current.annotations[0].strength).toBe(48);
			const undone = screenshotHistoryReducer(history, { type: "undo" });
			expect(undone.current.annotations[0].strength).toBe(12);
			expect(
				screenshotHistoryReducer(undone, { type: "redo" }).current.annotations[0].strength,
			).toBe(48);
		});

		it("changes mode and shape while keeping the region geometry", () => {
			const history = screenshotHistoryReducer(createScreenshotHistory(withBlurs()), {
				type: "commit",
				update: updateBlurAnnotation("new", { mode: "soft", shape: "ellipse" }),
			});
			expect(history.current.annotations[0]).toMatchObject({
				x: 4,
				y: 5,
				width: 30,
				height: 20,
				mode: "soft",
				shape: "ellipse",
				strength: 12,
			});
			expect(history.past).toHaveLength(1);
		});

		it("edits only the selected region and keeps the other regions untouched", () => {
			const doc = withBlurs();
			doc.annotations.push({ ...doc.annotations[0], id: "other", x: 60 });
			let history = screenshotHistoryReducer(createScreenshotHistory(doc), { type: "begin" });
			history = screenshotHistoryReducer(history, {
				type: "preview",
				update: updateBlurAnnotation("other", { strength: 30 }),
			});
			history = screenshotHistoryReducer(history, { type: "finish" });
			expect(history.current.annotations.map((item) => item.strength)).toEqual([
				12,
				undefined,
				30,
			]);
			expect(history.current.annotations[0]).toBe(doc.annotations[0]);
			expect(history.past).toHaveLength(1);
			// Undo and redo bring the second drag back one step at a time.
			let again = screenshotHistoryReducer(history, { type: "begin" });
			again = screenshotHistoryReducer(again, {
				type: "preview",
				update: updateBlurAnnotation("other", { strength: 40 }),
			});
			again = screenshotHistoryReducer(again, { type: "finish" });
			expect(again.past).toHaveLength(2);
			const undone = screenshotHistoryReducer(again, { type: "undo" });
			expect(undone.current.annotations[2].strength).toBe(30);
			expect(
				screenshotHistoryReducer(undone, { type: "redo" }).current.annotations[2].strength,
			).toBe(40);
		});

		it("does not leave an undo step when the dragged value ends where it started", () => {
			let history = screenshotHistoryReducer(createScreenshotHistory(withBlurs()), {
				type: "begin",
			});
			for (const strength of [30, 12]) {
				history = screenshotHistoryReducer(history, {
					type: "preview",
					update: updateBlurAnnotation("new", { strength }),
				});
			}
			history = screenshotHistoryReducer(history, { type: "finish" });
			expect(history.past).toHaveLength(0);
		});

		it("shows the selected region values in the controls, or the defaults without one", () => {
			const [selected, legacy] = withBlurs().annotations;
			expect(
				blurControlSettings(
					{ ...selected, strength: 30, mode: "soft", shape: "ellipse" },
					DEFAULT_BLUR_SETTINGS,
				),
			).toEqual({ strength: 30, mode: "soft", shape: "ellipse" });
			expect(blurControlSettings(null, DEFAULT_BLUR_SETTINGS)).toBe(DEFAULT_BLUR_SETTINGS);
			expect(blurControlSettings(legacy, DEFAULT_BLUR_SETTINGS)).toEqual(
				DEFAULT_BLUR_SETTINGS,
			);
		});

		it("leaves legacy blur and missing selections out of the history", () => {
			let history = createScreenshotHistory(withBlurs());
			for (const id of ["legacy", "missing", null]) {
				history = screenshotHistoryReducer(history, {
					type: "commit",
					update: updateBlurAnnotation(id, { strength: 40, mode: "soft" }),
				});
			}
			expect(history.past).toHaveLength(0);
			expect(history.current.annotations[1]).toEqual({
				id: "legacy",
				type: "blur",
				x: 1,
				y: 1,
				width: 9,
				height: 9,
			});
		});
	});
});
