import { describe, expect, it, vi } from "vitest";
import type { TimeoutScheduler } from "@/lib/withTimeout";
import { createSaveQueue } from "./saveQueue";

function manualScheduler() {
	const timers: Array<() => void> = [];
	const scheduler: TimeoutScheduler = {
		setTimeout: (handler) => timers.push(handler) - 1,
		clearTimeout: (handle) => {
			timers[handle as number] = () => undefined;
		},
	};
	return { scheduler, fire: (index: number) => timers[index]() };
}

describe("createSaveQueue", () => {
	it("runs tasks in order", async () => {
		const enqueue = createSaveQueue();
		const order: number[] = [];
		const a = enqueue(async () => {
			await Promise.resolve();
			order.push(1);
			return true;
		});
		const b = enqueue(async () => {
			order.push(2);
			return true;
		});
		await expect(Promise.all([a, b])).resolves.toEqual([true, true]);
		expect(order).toEqual([1, 2]);
	});

	it("lets later saves run after a task that never settles", async () => {
		const fake = manualScheduler();
		const enqueue = createSaveQueue({ timeoutMs: 30_000, scheduler: fake.scheduler });
		const onTimeout = vi.fn();
		const stuck = enqueue(() => new Promise<boolean>(() => {}), onTimeout);
		const next = enqueue(async () => true);
		await new Promise((resolve) => setTimeout(resolve, 0));
		fake.fire(0);
		await expect(stuck).resolves.toBe(false);
		expect(onTimeout).toHaveBeenCalledTimes(1);
		await expect(next).resolves.toBe(true);
	});

	it("keeps going after a task throws", async () => {
		const enqueue = createSaveQueue();
		const failed = enqueue(async () => {
			throw new Error("disk");
		});
		await expect(failed).rejects.toThrow("disk");
		await expect(enqueue(async () => true)).resolves.toBe(true);
	});
});
