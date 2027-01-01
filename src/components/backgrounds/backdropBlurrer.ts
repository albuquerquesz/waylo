import type { BlurJob } from "@/lib/gaussianBlur";
import BlurWorker from "./backdropBlur.worker?worker";

/**
 * Blurs pixels off the main thread, one request at a time. `next` is called when there is room for
 * work, so whatever changed while another blur was running is only drawn once, in its last state.
 * `onDone` gets null when there is no worker to do it.
 */
export function createBackdropBlurrer() {
	let worker: Worker | null = null;
	let busy = false;
	let waiting: (() => void) | null = null;

	const settle = (done: () => void) => {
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
			try {
				worker ??= new BlurWorker();
				worker.onmessage = ({ data }: MessageEvent<BlurJob["pixels"]>) =>
					settle(() => onDone(data));
				worker.onerror = () => {
					worker?.terminate();
					worker = null;
					settle(() => onDone(null));
				};
				worker.postMessage(job, [job.pixels.buffer]);
			} catch {
				settle(() => onDone(null));
			}
		},
		dispose() {
			worker?.terminate();
			worker = null;
			waiting = null;
			busy = false;
		},
	};
}
