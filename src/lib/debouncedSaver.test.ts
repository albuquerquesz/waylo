import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDebouncedSaver } from "./debouncedSaver";

describe("createDebouncedSaver", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("saves only the last value after 400 ms of quiet", () => {
		const save = vi.fn();
		const saver = createDebouncedSaver<number>(save);
		saver.schedule(1);
		vi.advanceTimersByTime(300);
		saver.schedule(2);
		vi.advanceTimersByTime(300);
		expect(save).not.toHaveBeenCalled();
		vi.advanceTimersByTime(100);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save).toHaveBeenCalledWith(2);
		expect(saver.hasPending()).toBe(false);
	});

	it("flush writes the pending value immediately, once", () => {
		const save = vi.fn();
		const saver = createDebouncedSaver<string>(save);
		saver.schedule("a");
		saver.flush();
		expect(save).toHaveBeenCalledWith("a");
		vi.advanceTimersByTime(1000);
		saver.flush();
		expect(save).toHaveBeenCalledTimes(1);
	});

	it("flush without a pending value does nothing", () => {
		const save = vi.fn();
		createDebouncedSaver(save).flush();
		expect(save).not.toHaveBeenCalled();
	});

	it("cancel drops the pending value", () => {
		const save = vi.fn();
		const saver = createDebouncedSaver<number>(save);
		saver.schedule(1);
		saver.cancel();
		vi.advanceTimersByTime(1000);
		saver.flush();
		expect(save).not.toHaveBeenCalled();
	});

	it("honors a custom delay", () => {
		const save = vi.fn();
		const saver = createDebouncedSaver<number>(save, { delayMs: 50 });
		saver.schedule(7);
		vi.advanceTimersByTime(49);
		expect(save).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(save).toHaveBeenCalledWith(7);
	});
});
