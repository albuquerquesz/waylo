import { describe, expect, it, vi } from "vitest";
import { createLatestValueFrameScheduler } from "./latestValueFrameScheduler";

function createManualFrames() {
	let nextHandle = 1;
	const callbacks = new Map<number, () => void>();
	return {
		request: (callback: () => void) => {
			const handle = nextHandle++;
			callbacks.set(handle, callback);
			return handle;
		},
		cancel: (handle: number) => {
			callbacks.delete(handle);
		},
		runNext: () => {
			const [handle, callback] = callbacks.entries().next().value ?? [];
			if (handle === undefined || !callback) return false;
			callbacks.delete(handle);
			callback();
			return true;
		},
		pendingCount: () => callbacks.size,
	};
}

describe("createLatestValueFrameScheduler", () => {
	it("applies only the latest value once per frame", () => {
		const frames = createManualFrames();
		const apply = vi.fn();
		const scheduler = createLatestValueFrameScheduler<number>(
			apply,
			frames.request,
			frames.cancel,
		);

		for (let value = 1; value <= 50; value++) scheduler.schedule(value);

		expect(frames.pendingCount()).toBe(1);
		expect(apply).not.toHaveBeenCalled();
		frames.runNext();
		expect(apply).toHaveBeenCalledTimes(1);
		expect(apply).toHaveBeenCalledWith(50);
	});

	it("schedules a new frame after the previous one ran", () => {
		const frames = createManualFrames();
		const apply = vi.fn();
		const scheduler = createLatestValueFrameScheduler<number>(
			apply,
			frames.request,
			frames.cancel,
		);

		scheduler.schedule(1);
		frames.runNext();
		scheduler.schedule(2);
		frames.runNext();

		expect(apply.mock.calls).toEqual([[1], [2]]);
	});

	it("flush applies the pending value immediately and cancels the frame", () => {
		const frames = createManualFrames();
		const apply = vi.fn();
		const scheduler = createLatestValueFrameScheduler<number>(
			apply,
			frames.request,
			frames.cancel,
		);

		scheduler.schedule(7);
		scheduler.flush();

		expect(apply).toHaveBeenCalledWith(7);
		expect(frames.pendingCount()).toBe(0);
		scheduler.flush();
		expect(apply).toHaveBeenCalledTimes(1);
	});

	it("cancel drops the pending value", () => {
		const frames = createManualFrames();
		const apply = vi.fn();
		const scheduler = createLatestValueFrameScheduler<number>(
			apply,
			frames.request,
			frames.cancel,
		);

		scheduler.schedule(3);
		scheduler.cancel();
		frames.runNext();

		expect(apply).not.toHaveBeenCalled();
		expect(frames.pendingCount()).toBe(0);
	});
});
