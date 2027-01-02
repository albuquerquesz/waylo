import type { BackdropRequest, BackdropResponse } from "./backdropDecoder.worker";
import BackdropWorker from "./backdropDecoder.worker?worker";

type Job = BackdropRequest & {
	signal: AbortSignal;
	onReady: (bitmap: BackdropResponse) => void;
};

const queue: Job[] = [];
let decoding = false;

/** The latest request goes first; the ones given up in the meantime are never decoded. */
function takeNext(): Job | undefined {
	let job = queue.pop();
	while (job?.signal.aborted) job = queue.pop();
	return job;
}

// One full-size image at a time keeps the memory peak low. Each one gets its own worker: WebKitGTK
// reuses the memory of a bitmap received from a worker when that worker decodes the next image, and
// ending the worker also frees the full-size original right away.
function runNext() {
	if (decoding) return;
	const job = takeNext();
	if (!job) return;
	decoding = true;
	const { url, maxEdge, signal, onReady } = job;
	let worker: Worker | null = null;
	const finish = (bitmap: BackdropResponse) => {
		if (!signal.aborted) onReady(bitmap);
		bitmap?.close();
		worker?.terminate();
		decoding = false;
		runNext();
	};
	try {
		worker = new BackdropWorker();
		worker.onmessage = ({ data }: MessageEvent<BackdropResponse>) => finish(data);
		worker.onerror = () => finish(null);
		worker.postMessage({ url, maxEdge } satisfies BackdropRequest);
	} catch {
		finish(null);
	}
}

/**
 * Decodes and downscales an image off the main thread. `onReady` has to copy the bitmap, which is
 * closed as soon as it returns. It gets null when the image cannot be decoded here, and it is not
 * called after the signal is aborted.
 */
export function decodeBackdrop(
	url: string,
	maxEdge: number,
	signal: AbortSignal,
	onReady: (bitmap: BackdropResponse) => void,
) {
	queue.push({ url: new URL(url, globalThis.location?.href).href, maxEdge, signal, onReady });
	runNext();
}
