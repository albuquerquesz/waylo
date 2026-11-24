import { afterEach, describe, expect, it } from "vitest";
import {
	countRender,
	DroppedFramesTracker,
	FrameStats,
	formatPerfReport,
	formatProbeExtras,
	isPerfProbeEnabled,
	PERF_PROBE_STORAGE_KEY,
	type PerfProbeStorage,
	SeekLatencyTracker,
	StallDetector,
	setPerfProbeActive,
	setPerfProbeEnabled,
	setRenderCountingEnabled,
	setTimedClock,
	takeRenderCounts,
	takeTimedStats,
	timed,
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

describe("StallDetector", () => {
	function createFakeTimer() {
		let time = 0;
		let handler: (() => void) | null = null;
		return {
			now: () => time,
			setInterval: (fn: () => void) => {
				handler = fn;
				return 1;
			},
			clearInterval: () => {
				handler = null;
			},
			fire: (elapsed: number) => {
				time += elapsed;
				handler?.();
			},
			isRunning: () => handler !== null,
		};
	}

	it("counts drift above the thresholds per window", () => {
		const timer = createFakeTimer();
		const detector = new StallDetector({ ...timer, intervalMs: 50 });
		detector.start();
		timer.fire(50);
		timer.fire(180); // 130 late
		timer.fire(600); // 550 late
		timer.fire(1100); // 1050 late
		expect(detector.takeWindow()).toEqual({
			maxDriftMs: 1050,
			over100: 3,
			over500: 2,
			over1000: 1,
		});
		expect(detector.takeWindow().over100).toBe(0);
	});

	it("stops its timer", () => {
		const timer = createFakeTimer();
		const detector = new StallDetector({ ...timer });
		detector.start();
		expect(timer.isRunning()).toBe(true);
		detector.stop();
		expect(timer.isRunning()).toBe(false);
	});
});

describe("SeekLatencyTracker", () => {
	it("reports percentiles and long pending seeks", () => {
		let time = 0;
		const tracker = new SeekLatencyTracker(() => time);
		const a = {};
		for (const latency of [10, 20, 30, 40, 200]) {
			tracker.seeking(a);
			time += latency;
			tracker.seeked(a);
		}
		const stuck = {};
		tracker.seeking(stuck);
		time += 1500;
		const snapshot = tracker.takeWindow();
		expect(snapshot).toMatchObject({
			count: 5,
			p50Ms: 30,
			maxMs: 200,
			pendingOverOneSecond: 1,
		});
		expect(snapshot.p95Ms).toBe(200);
	});

	it("ignores seeked without seeking and forgotten elements", () => {
		const tracker = new SeekLatencyTracker(() => 0);
		const video = {};
		tracker.seeked(video);
		tracker.seeking(video);
		tracker.forget(video);
		expect(tracker.takeWindow()).toMatchObject({ count: 0, pendingOverOneSecond: 0 });
	});
});

describe("DroppedFramesTracker", () => {
	it("returns deltas and handles counter resets", () => {
		const tracker = new DroppedFramesTracker();
		const video = {
			quality: { droppedVideoFrames: 2, totalVideoFrames: 100 },
			getVideoPlaybackQuality() {
				return this.quality;
			},
		};
		expect(tracker.takeWindow([video])).toEqual({ dropped: 2, total: 100 });
		video.quality = { droppedVideoFrames: 5, totalVideoFrames: 160 };
		expect(tracker.takeWindow([video])).toEqual({ dropped: 3, total: 60 });
		video.quality = { droppedVideoFrames: 0, totalVideoFrames: 10 };
		expect(tracker.takeWindow([video])).toEqual({ dropped: 0, total: 10 });
		expect(tracker.takeWindow([{}])).toEqual({ dropped: 0, total: 0 });
	});
});

describe("timed", () => {
	afterEach(() => {
		setPerfProbeActive(false);
		setTimedClock(null);
	});

	it("calls straight through and records nothing while inactive", () => {
		expect(timed("x", () => 7)).toBe(7);
		expect(takeTimedStats()).toEqual([]);
	});

	it("records sync and async calls, slowest first", async () => {
		let time = 0;
		setTimedClock(() => time);
		setPerfProbeActive(true);
		timed("fast", () => {
			time += 5;
		});
		await timed("slow", async () => {
			time += 80;
		});
		expect(() =>
			timed("boom", () => {
				time += 10;
				throw new Error("x");
			}),
		).toThrow("x");
		const stats = takeTimedStats(2);
		expect(stats.map((entry) => entry.name)).toEqual(["slow", "boom"]);
		expect(stats[0].maxMs).toBe(80);
		expect(takeTimedStats()).toEqual([]);
	});
});

describe("formatProbeExtras", () => {
	it("prints stalls, seeks, dropped frames and slowest calls", () => {
		const text = formatProbeExtras({
			stalls: { maxDriftMs: 320, over100: 2, over500: 0, over1000: 0 },
			seeks: { count: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, pendingOverOneSecond: 0 },
			dropped: { dropped: 3, total: 60 },
			slowest: [{ name: "ipc:save_project_file", count: 1, totalMs: 40, maxMs: 40 }],
			mediaElements: 4,
		});
		expect(text).toContain("stall max 320ms  >100 2");
		expect(text).toContain("seek none");
		expect(text).toContain("dropped 3/60  media elements 4");
		expect(text).toContain("ipc:save_project_file 40ms x1");
	});
});
