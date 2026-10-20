import type { ScreenshotDocument } from "../../lib/tauriApi";

export type ScreenshotHistory = {
	current: ScreenshotDocument;
	past: ScreenshotDocument[];
	future: ScreenshotDocument[];
	transactionStart: ScreenshotDocument | null;
};

export type ScreenshotHistoryAction =
	| { type: "load"; document: ScreenshotDocument }
	| { type: "commit"; update: (document: ScreenshotDocument) => ScreenshotDocument }
	| { type: "begin" }
	| { type: "preview"; update: (document: ScreenshotDocument) => ScreenshotDocument }
	| { type: "finish" }
	| { type: "cancel" }
	| { type: "undo" }
	| { type: "redo" };

const MAX_HISTORY_ENTRIES = 100;

export function createScreenshotHistory(document: ScreenshotDocument): ScreenshotHistory {
	return { current: document, past: [], future: [], transactionStart: null };
}

function sameDocument(left: ScreenshotDocument, right: ScreenshotDocument): boolean {
	if (left === right) return true;
	// Frame-only edits keep the annotation array; skip serializing every pen point.
	if (left.annotations === right.annotations) {
		return (
			JSON.stringify({ ...left, annotations: null }) ===
			JSON.stringify({ ...right, annotations: null })
		);
	}
	return JSON.stringify(left) === JSON.stringify(right);
}

function pushPast(past: ScreenshotDocument[], document: ScreenshotDocument): ScreenshotDocument[] {
	return [...past, document].slice(-MAX_HISTORY_ENTRIES);
}

function finishTransaction(state: ScreenshotHistory): ScreenshotHistory {
	const before = state.transactionStart;
	if (!before) return state;
	if (sameDocument(before, state.current)) return { ...state, transactionStart: null };
	return {
		current: state.current,
		past: pushPast(state.past, before),
		future: [],
		transactionStart: null,
	};
}

export function screenshotHistoryReducer(
	state: ScreenshotHistory,
	action: ScreenshotHistoryAction,
): ScreenshotHistory {
	switch (action.type) {
		case "load":
			return createScreenshotHistory(action.document);
		case "begin":
			return state.transactionStart ? state : { ...state, transactionStart: state.current };
		case "preview": {
			const next = action.update(state.current);
			if (sameDocument(next, state.current)) return state;
			return {
				...state,
				current: next,
				transactionStart: state.transactionStart ?? state.current,
			};
		}
		case "finish":
			return finishTransaction(state);
		case "cancel":
			return state.transactionStart
				? { ...state, current: state.transactionStart, transactionStart: null }
				: state;
		case "commit": {
			const settled = finishTransaction(state);
			const next = action.update(settled.current);
			if (sameDocument(next, settled.current)) return settled;
			return {
				current: next,
				past: pushPast(settled.past, settled.current),
				future: [],
				transactionStart: null,
			};
		}
		case "undo": {
			const settled = finishTransaction(state);
			const previous = settled.past[settled.past.length - 1];
			if (!previous) return settled;
			return {
				current: previous,
				past: settled.past.slice(0, -1),
				future: [...settled.future, settled.current],
				transactionStart: null,
			};
		}
		case "redo": {
			const settled = finishTransaction(state);
			const next = settled.future[settled.future.length - 1];
			if (!next) return settled;
			return {
				current: next,
				past: pushPast(settled.past, settled.current),
				future: settled.future.slice(0, -1),
				transactionStart: null,
			};
		}
	}
}
