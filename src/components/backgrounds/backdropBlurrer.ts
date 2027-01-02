import type { BlurJob } from "@/lib/gaussianBlur";
import BlurWorker from "./backdropBlur.worker?worker";

/** Blurs take up to a third of a second; a worker silent for this long is not coming back. */
const WORKER_TIMEOUT_MS = 2000;

/**
 * Blurs pixels off the main thread, one request at a time. `next` is called when there is room for
 * work, so whatever changed while another blur was running is only drawn once, in its last state.
 * `onDone` gets null when there is no worker to do it, or it takes too long.
 */
export function createBackdropBlurrer() {
	let worker: Worker | null = null;
	let busy = false;
	let waiting: (() => void) | null = null;
	let timeout: ReturnType<typeof setTimeout> | undefined;

	const settle = (done: () => void) => {
		clearTimeout(timeout);
		busy = false;
		done();
		const next = waiting;
		waiting = null;
		next?.();
	};
	return {
		whenFree(next: () => void) {
			if (busy) waiting = next;
			else next();
		},
		blur(job: BlurJob, onDone: (pixels: BlurJob["pixels"] | null) => void) {
			busy = true;
			const giveUp = () => {
				worker?.terminate();
				worker = null;
				settle(() => onDone(null));
			};
			try {
				worker ??= new BlurWorker();
				worker.onmessage = ({ data }: MessageEvent<BlurJob["pixels"]>) =>
					settle(() => onDone(data));
				worker.onerror = giveUp;
				timeout = setTimeout(giveUp, WORKER_TIMEOUT_MS);
				worker.postMessage(job, [job.pixels.buffer]);
			} catch {
				giveUp();
			}
		},
		dispose() {
			clearTimeout(timeout);
			worker?.terminate();
			worker = null;
			waiting = null;
			busy = false;
		},
	};
}
