import { describe, expect, it, vi } from "vitest";
import { TimeoutError, type TimeoutScheduler, withTimeout } from "./withTimeout";

function createScheduler() {
	const timers = new Map<number, () => void>();
	let next = 1;
	const scheduler: TimeoutScheduler = {
		setTimeout: (handler) => {
			timers.set(next, handler);
			return next++;
		},
		clearTimeout: (handle) => void timers.delete(handle as number),
	};
	return {
		scheduler,
		pending: () => timers.size,
		fireAll: () => {
			for (const handler of [...timers.values()]) handler();
		},
	};
}

describe("withTimeout", () => {
	it("resolves with the value and clears the timer", async () => {
		const fake = createScheduler();
		await expect(
			withTimeout(Promise.resolve(5), 100, { scheduler: fake.scheduler }),
		).resolves.toBe(5);
		expect(fake.pending()).toBe(0);
	});

	it("passes through the original rejection", async () => {
		const fake = createScheduler();
		await expect(
			withTimeout(Promise.reject(new Error("boom")), 100, { scheduler: fake.scheduler }),
		).rejects.toThrow("boom");
		expect(fake.pending()).toBe(0);
	});

	it("rejects with TimeoutError when the promise never settles", async () => {
		const fake = createScheduler();
		const result = withTimeout(new Promise<void>(() => {}), 800, {
			scheduler: fake.scheduler,
			label: "refreshFrame",
		});
		fake.fireAll();
		await expect(result).rejects.toBeInstanceOf(TimeoutError);
		await expect(result).rejects.toThrow("refreshFrame timed out after 800 ms");
	});

	it("resolves with the fallback and calls onTimeout once", async () => {
		const fake = createScheduler();
		const onTimeout = vi.fn();
		const result = withTimeout(new Promise<string>(() => {}), 10, {
			scheduler: fake.scheduler,
			fallback: { value: "late" },
			onTimeout,
		});
		fake.fireAll();
		await expect(result).resolves.toBe("late");
		expect(onTimeout).toHaveBeenCalledTimes(1);
	});

	it("does not call onTimeout when the promise wins", async () => {
		const fake = createScheduler();
		const onTimeout = vi.fn();
		await withTimeout(Promise.resolve(1), 10, { scheduler: fake.scheduler, onTimeout });
		expect(onTimeout).not.toHaveBeenCalled();
	});

	it("is cancellable with an abort signal", async () => {
		const fake = createScheduler();
		const controller = new AbortController();
		const result = withTimeout(new Promise<void>(() => {}), 1000, {
			scheduler: fake.scheduler,
			signal: controller.signal,
		});
		controller.abort(new Error("cancelled"));
		await expect(result).rejects.toThrow("cancelled");
		expect(fake.pending()).toBe(0);
	});

	it("rejects immediately for an already aborted signal", async () => {
		const fake = createScheduler();
		const controller = new AbortController();
		controller.abort(new Error("already"));
		await expect(
			withTimeout(new Promise<void>(() => {}), 1000, {
				scheduler: fake.scheduler,
				signal: controller.signal,
			}),
		).rejects.toThrow("already");
	});
});
