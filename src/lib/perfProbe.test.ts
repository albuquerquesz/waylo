import { afterEach, describe, expect, it } from "vitest";
import {
	countRender,
	FrameStats,
	formatPerfReport,
	isPerfProbeEnabled,
	PERF_PROBE_STORAGE_KEY,
	type PerfProbeStorage,
	setPerfProbeEnabled,
	setRenderCountingEnabled,
	takeRenderCounts,
} from "./perfProbe";

function createStorage(initial: Record<string, string> = {}): PerfProbeStorage {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => void data.set(key, value),
		removeItem: (key) => void data.delete(key),
	};
}

afterEach(() => setRenderCountingEnabled(false));

describe("isPerfProbeEnabled", () => {
	it("is off by default", () => {
		expect(isPerfProbeEnabled("", createStorage())).toBe(false);
		expect(isPerfProbeEnabled("?windowType=editor", null)).toBe(false);
	});

	it("turns on from the URL or the stored flag", () => {
		expect(isPerfProbeEnabled("?windowType=editor&perf=1", null)).toBe(true);
		expect(isPerfProbeEnabled("", createStorage({ [PERF_PROBE_STORAGE_KEY]: "1" }))).toBe(true);
		expect(isPerfProbeEnabled("?perf=0", createStorage())).toBe(false);
	});

	it("survives throwing storage", () => {
		const broken: PerfProbeStorage = {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("denied");
			},
			removeItem: () => {
				throw new Error("denied");
			},
		};
		expect(isPerfProbeEnabled("", broken)).toBe(false);
		expect(() => setPerfProbeEnabled(broken, true)).not.toThrow();
	});

	it("round trips through setPerfProbeEnabled", () => {
		const storage = createStorage();
		setPerfProbeEnabled(storage, true);
		expect(isPerfProbeEnabled("", storage)).toBe(true);
		setPerfProbeEnabled(storage, false);
		expect(isPerfProbeEnabled("", storage)).toBe(false);
	});
});

describe("FrameStats", () => {
	it("reports an empty snapshot without samples", () => {
		expect(new FrameStats().snapshot().frames).toBe(0);
	});

	it("computes fps, p95, worst and slow frames", () => {
		const stats = new FrameStats();
		for (let index = 0; index < 19; index++) stats.record(16);
		stats.record(100);
		const snapshot = stats.snapshot();
		expect(snapshot.frames).toBe(20);
		expect(snapshot.worstFrameMs).toBe(100);
		expect(snapshot.p95FrameMs).toBe(16);
		expect(snapshot.slowFrames).toBe(1);
		expect(snapshot.fps).toBeCloseTo((20 * 1000) / (19 * 16 + 100), 5);
	});

	it("keeps only the rolling window and ignores invalid samples", () => {
		const stats = new FrameStats(3);
		for (const value of [100, 10, 10, 10, Number.NaN, -4]) stats.record(value);
		const snapshot = stats.snapshot();
		expect(snapshot.frames).toBe(3);
		expect(snapshot.worstFrameMs).toBe(10);
	});
});

describe("render counters", () => {
	it("do nothing while disabled", () => {
		countRender("VideoEditor");
		expect(takeRenderCounts()).toEqual({});
	});

	it("count and reset when enabled", () => {
		setRenderCountingEnabled(true);
		countRender("VideoEditor");
		countRender("VideoEditor");
		countRender("SettingsPanel");
		expect(takeRenderCounts()).toEqual({ VideoEditor: 2, SettingsPanel: 1 });
		expect(takeRenderCounts()).toEqual({});
	});
});

describe("formatPerfReport", () => {
	it("prints frame stats and renders per second", () => {
		const text = formatPerfReport(
			{
				frames: 60,
				fps: 58.2,
				avgFrameMs: 17.2,
				p95FrameMs: 25,
				worstFrameMs: 80,
				slowFrames: 2,
			},
			{ VideoEditor: 60, SettingsPanel: 30 },
			2,
		);
		expect(text).toContain("fps 58.2");
		expect(text).toContain("SettingsPanel 15.0/s");
		expect(text).toContain("VideoEditor 30.0/s");
	});
});
