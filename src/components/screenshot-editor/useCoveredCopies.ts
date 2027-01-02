import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveFailure } from "../../lib/runtime/runtimeErrors";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { onWindowCloseRequested } from "../../lib/windowClose";
import { withTimeout } from "../../lib/withTimeout";

const COVER_DELAY_MS = 600;
const CLOSE_TIMEOUT_MS = 15_000;

type CoverResult = { file: SaveFailure | null; clipboardFailed: boolean };
type Params = {
	document: ScreenshotDocument;
	/** The document in the edited PNG on disk. */
	renderedDocument: ScreenshotDocument | null;
	/** False while the capture loads and while a drag or slider is still changing it. */
	ready: boolean;
	/** Whether something is being drawn right now; a full-quality render would freeze it. */
	drawing: () => boolean;
	/** Writes the edited PNG and swaps the clipboard copy. */
	cover: (document: ScreenshotDocument) => Promise<CoverResult>;
	saveDocument: (document: ScreenshotDocument) => Promise<void>;
};

const coversOf = (document: ScreenshotDocument | null) =>
	document?.annotations.filter(({ type }) => type === "blur") ?? [];

/** Whether the document covers something that the edited PNG still shows. */
function needsCover(document: ScreenshotDocument, rendered: ScreenshotDocument | null) {
	const covers = coversOf(document);
	const renderedCovers = coversOf(rendered);
	return (
		covers.length > 0 &&
		(covers.length !== renderedCovers.length ||
			covers.some((cover, index) => cover !== renderedCovers[index]))
	);
}

/**
 * A capture is saved and copied before anyone edits it. Once something is covered, this updates
 * both copies on its own, instead of waiting for Save or Copy.
 */
export function useCoveredCopies(params: Params) {
	const { document, renderedDocument, ready } = params;
	const latest = useRef(params);
	latest.current = params;
	const [fileFailure, setFileFailure] = useState<SaveFailure | null>(null);
	const [clipboardFailed, setClipboardState] = useState(false);
	const clipboardFailedRef = useRef(false);
	const setClipboardFailed = useCallback((failed: boolean) => {
		clipboardFailedRef.current = failed;
		setClipboardState(failed);
	}, []);
	const [closing, setClosing] = useState(false);
	/** The document that kept the window open once. Closing it again goes ahead. */
	const warned = useRef<ScreenshotDocument | null>(null);
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const active = coversOf(document).length > 0;
	const pending = needsCover(document, renderedDocument);

	/** Full-quality renders share one canvas and one file, so they run one at a time. */
	const enqueue = useCallback((task: () => Promise<void>) => {
		const run = queue.current.then(task);
		queue.current = run.catch(() => undefined);
		return run;
	}, []);

	/** Resolves once earlier updates are done too, to whether both copies are covered. */
	const coverNow = useCallback(async () => {
		let fileFailed = false;
		await enqueue(async () => {
			const { document, renderedDocument, cover } = latest.current;
			if (!needsCover(document, renderedDocument)) return;
			const result = await cover(document).catch(
				(): CoverResult => ({ file: "other", clipboardFailed: true }),
			);
			setFileFailure(result.file);
			setClipboardFailed(result.clipboardFailed);
			fileFailed = result.file !== null;
		});
		return !fileFailed && !clipboardFailedRef.current;
	}, [enqueue, setClipboardFailed]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: after a failure, any later edit tries again.
	useEffect(() => {
		if (!pending) setFileFailure(null);
		if (!ready || !pending) return;
		let timer = 0;
		const coverWhenIdle = () => {
			if (latest.current.drawing()) timer = window.setTimeout(coverWhenIdle, COVER_DELAY_MS);
			else void coverNow();
		};
		timer = window.setTimeout(coverWhenIdle, COVER_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [document, ready, pending, coverNow]);

	useEffect(() => {
		if (!pending && !clipboardFailed) warned.current = null;
	}, [pending, clipboardFailed]);

	// Closing right after covering something would otherwise skip the update. If it fails, the
	// window stays open once, with the warning on screen.
	useEffect(() => {
		const finish = async () => {
			for (;;) {
				const { document, renderedDocument, saveDocument } = latest.current;
				const saved =
					!needsCover(document, renderedDocument) ||
					(await saveDocument(document).then(
						() => true,
						() => false,
					));
				if (!(await coverNow()) || !saved) return false;
				// Something may have been covered while waiting.
				if (latest.current.document === document) return true;
			}
		};
		return onWindowCloseRequested(async () => {
			const { document } = latest.current;
			if (coversOf(document).length === 0 || warned.current === document) return true;
			setClosing(true);
			// A write that never ends must not trap the person in the window.
			const covered = await withTimeout(finish(), CLOSE_TIMEOUT_MS, {
				fallback: { value: false },
				onTimeout: () => {
					setFileFailure("other");
					setClipboardFailed(true);
				},
			});
			setClosing(false);
			warned.current = covered ? null : latest.current.document;
			return covered;
		});
	}, [coverNow, setClipboardFailed]);

	return {
		active,
		fileFailure: pending ? fileFailure : null,
		clipboardFailed: active && clipboardFailed,
		clipboardReplaced: () => setClipboardFailed(false),
		closing,
		enqueue,
	};
}
