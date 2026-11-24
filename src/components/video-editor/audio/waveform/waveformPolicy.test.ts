import { describe, expect, it } from "vitest";
import {
	createTaskQueue,
	decideWaveformSource,
	WAVEFORM_MAX_SOURCE_BYTES,
	WAVEFORM_MAX_SOURCE_DURATION_SECONDS,
} from "./waveformPolicy";

describe("decideWaveformSource", () => {
	it("generates for normal sources and when sizes are unknown", () => {
		expect(decideWaveformSource({ byteLength: 50 * 1024 * 1024, durationSeconds: 120 })).toBe(
			"generate",
		);
		expect(decideWaveformSource({ byteLength: null })).toBe("generate");
		expect(decideWaveformSource({ byteLength: WAVEFORM_MAX_SOURCE_BYTES })).toBe("generate");
	});

	it("skips oversized files", () => {
		expect(decideWaveformSource({ byteLength: WAVEFORM_MAX_SOURCE_BYTES + 1 })).toBe(
			"skip-size",
		);
	});

	it("skips very long media", () => {
		expect(
			decideWaveformSource({
				byteLength: 1000,
				durationSeconds: WAVEFORM_MAX_SOURCE_DURATION_SECONDS + 1,
			}),
		).toBe("skip-duration");
		expect(
			decideWaveformSource({
				byteLength: 1000,
				durationSeconds: WAVEFORM_MAX_SOURCE_DURATION_SECONDS,
			}),
		).toBe("generate");
		expect(decideWaveformSource({ byteLength: 1, durationSeconds: Number.NaN })).toBe(
			"generate",
		);
	});
});

describe("createTaskQueue", () => {
	function deferred<T>() {
		let resolve!: (value: T) => void;
		let reject!: (error: unknown) => void;
		const promise = new Promise<T>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	}

	it("runs one task at a time, in order", async () => {
		const run = createTaskQueue(1);
		const first = deferred<string>();
		const second = deferred<string>();
		const third = deferred<string>();
		const started: string[] = [];
		const results = [
			run(() => (started.push("a"), first.promise)),
			run(() => (started.push("b"), second.promise)),
			run(() => (started.push("c"), third.promise)),
		];
		await Promise.resolve();
		expect(started).toEqual(["a"]);
		first.resolve("A");
		await results[0];
		await Promise.resolve();
		expect(started).toEqual(["a", "b"]);
		second.resolve("B");
		await results[1];
		await Promise.resolve();
		expect(started).toEqual(["a", "b", "c"]);
		third.resolve("C");
		await expect(Promise.all(results)).resolves.toEqual(["A", "B", "C"]);
	});

	it("keeps going after a failure and after a synchronous throw", async () => {
		const run = createTaskQueue(1);
		const failing = run(() => Promise.reject(new Error("decode")));
		const throwing = run(() => {
			throw new Error("sync");
		});
		const fine = run(async () => "ok");
		await expect(failing).rejects.toThrow("decode");
		await expect(throwing).rejects.toThrow("sync");
		await expect(fine).resolves.toBe("ok");
	});

	it("allows the configured concurrency", async () => {
		const run = createTaskQueue(2);
		let inFlight = 0;
		let maxInFlight = 0;
		const task = async () => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 5));
			inFlight -= 1;
		};
		await Promise.all([run(task), run(task), run(task), run(task)]);
		expect(maxInFlight).toBe(2);
	});
});
