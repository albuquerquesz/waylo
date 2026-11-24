/**
 * Opt-in frame time probe for diagnosing editor lag on a real machine.
 *
 * Off by default. Enable with `?perf=1` in the page URL, with
 * `localStorage["waylo.perfProbe"] = "1"`, or by pressing Ctrl+Alt+Shift+P in
 * the editor (which toggles the stored flag). While disabled the only cost is
 * one boolean check per instrumented render.
 */
export const PERF_PROBE_STORAGE_KEY = "waylo.perfProbe";

export interface PerfProbeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export function isPerfProbeEnabled(search: string, storage: PerfProbeStorage | null): boolean {
	try {
		if (new URLSearchParams(search).get("perf") === "1") return true;
		return storage?.getItem(PERF_PROBE_STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}

export function setPerfProbeEnabled(storage: PerfProbeStorage | null, enabled: boolean): void {
	try {
		if (enabled) storage?.setItem(PERF_PROBE_STORAGE_KEY, "1");
		else storage?.removeItem(PERF_PROBE_STORAGE_KEY);
	} catch {
		// Storage can be unavailable in locked down webviews; the probe stays off.
	}
}

export interface FrameStatsSnapshot {
	frames: number;
	fps: number;
	avgFrameMs: number;
	p95FrameMs: number;
	worstFrameMs: number;
	/** Frames slower than 33.4 ms, i.e. below 30 fps. */
	slowFrames: number;
}

/** Rolling window of requestAnimationFrame intervals. */
export class FrameStats {
	private readonly samples: number[] = [];

	constructor(private readonly windowSize = 120) {}

	record(frameMs: number): void {
		if (!Number.isFinite(frameMs) || frameMs < 0) return;
		this.samples.push(frameMs);
		if (this.samples.length > this.windowSize) this.samples.shift();
	}

	reset(): void {
		this.samples.length = 0;
	}

	snapshot(): FrameStatsSnapshot {
		const frames = this.samples.length;
		if (frames === 0) {
			return {
				frames: 0,
				fps: 0,
				avgFrameMs: 0,
				p95FrameMs: 0,
				worstFrameMs: 0,
				slowFrames: 0,
			};
		}
		const total = this.samples.reduce((sum, value) => sum + value, 0);
		const sorted = [...this.samples].sort((a, b) => a - b);
		const p95Index = Math.min(frames - 1, Math.ceil(frames * 0.95) - 1);
		return {
			frames,
			fps: total > 0 ? (frames * 1000) / total : 0,
			avgFrameMs: total / frames,
			p95FrameMs: sorted[p95Index],
			worstFrameMs: sorted[frames - 1],
			slowFrames: this.samples.filter((value) => value > 33.4).length,
		};
	}
}

const renderCounts = new Map<string, number>();
let renderCountingEnabled = false;

export function setRenderCountingEnabled(enabled: boolean): void {
	renderCountingEnabled = enabled;
	if (!enabled) renderCounts.clear();
}

/** Call from a component body; a no-op unless the probe is enabled. */
export function countRender(name: string): void {
	if (!renderCountingEnabled) return;
	renderCounts.set(name, (renderCounts.get(name) ?? 0) + 1);
}

/** Return and clear the counts accumulated since the last call. */
export function takeRenderCounts(): Record<string, number> {
	const result = Object.fromEntries(renderCounts);
	renderCounts.clear();
	return result;
}

export function formatPerfReport(
	stats: FrameStatsSnapshot,
	renders: Record<string, number>,
	intervalSeconds: number,
): string {
	const perSecond = Object.entries(renders)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(
			([name, count]) => `${name} ${(count / Math.max(0.001, intervalSeconds)).toFixed(1)}/s`,
		)
		.join("  ");
	return [
		`fps ${stats.fps.toFixed(1)}  avg ${stats.avgFrameMs.toFixed(1)}ms  p95 ${stats.p95FrameMs.toFixed(1)}ms  worst ${stats.worstFrameMs.toFixed(1)}ms  slow ${stats.slowFrames}/${stats.frames}`,
		perSecond ? `renders: ${perSecond}` : "renders: none",
	].join("\n");
}

// ---------------------------------------------------------------------------
// Stalls, seek latency, dropped frames and timed calls. Everything below is
// inert unless the overlay turns the probe on.
// ---------------------------------------------------------------------------

export type Clock = () => number;

const defaultClock: Clock = () =>
	typeof performance !== "undefined" ? performance.now() : Date.now();

let probeActive = false;

/** Turned on by the overlay while the probe is enabled. */
export function setPerfProbeActive(active: boolean): void {
	probeActive = active;
	if (!active) {
		timedStats.clear();
	}
}

export function isPerfProbeActive(): boolean {
	return probeActive;
}

export interface StallSnapshot {
	maxDriftMs: number;
	over100: number;
	over500: number;
	over1000: number;
}

export interface StallDetectorOptions {
	intervalMs?: number;
	now?: Clock;
	setInterval?: (handler: () => void, ms: number) => unknown;
	clearInterval?: (handle: unknown) => void;
}

/**
 * Measures main thread stalls as the drift of a fixed interval timer: a timer
 * that fires 400 ms late means the thread was blocked for about 400 ms.
 */
export class StallDetector {
	private readonly intervalMs: number;
	private readonly now: Clock;
	private readonly schedule: (handler: () => void, ms: number) => unknown;
	private readonly cancel: (handle: unknown) => void;
	private handle: unknown = null;
	private last = 0;
	private window: StallSnapshot = { maxDriftMs: 0, over100: 0, over500: 0, over1000: 0 };

	constructor(options: StallDetectorOptions = {}) {
		this.intervalMs = options.intervalMs ?? 50;
		this.now = options.now ?? defaultClock;
		this.schedule = options.setInterval ?? ((handler, ms) => setInterval(handler, ms));
		this.cancel =
			options.clearInterval ??
			((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
	}

	start(): void {
		if (this.handle !== null) return;
		this.last = this.now();
		this.handle = this.schedule(() => this.tick(), this.intervalMs);
	}

	stop(): void {
		if (this.handle === null) return;
		this.cancel(this.handle);
		this.handle = null;
	}

	private tick(): void {
		const current = this.now();
		const drift = Math.max(0, current - this.last - this.intervalMs);
		this.last = current;
		this.window.maxDriftMs = Math.max(this.window.maxDriftMs, drift);
		if (drift > 100) this.window.over100 += 1;
		if (drift > 500) this.window.over500 += 1;
		if (drift > 1000) this.window.over1000 += 1;
	}

	/** Return the stats since the last call and start a new window. */
	takeWindow(): StallSnapshot {
		const result = this.window;
		this.window = { maxDriftMs: 0, over100: 0, over500: 0, over1000: 0 };
		return result;
	}
}

export interface SeekLatencySnapshot {
	count: number;
	p50Ms: number;
	p95Ms: number;
	maxMs: number;
	/** Seeks still waiting for `seeked` for more than one second. */
	pendingOverOneSecond: number;
}

/** Tracks time from `seeking` to `seeked` per media element. */
export class SeekLatencyTracker {
	private readonly pending = new Map<unknown, number>();
	private samples: number[] = [];

	constructor(
		private readonly now: Clock = defaultClock,
		private readonly maxSamples = 200,
	) {}

	seeking(key: unknown): void {
		// A new seek on the same element replaces the previous one; the browser
		// cancels the older seek and only fires `seeked` for the last.
		this.pending.set(key, this.now());
	}

	seeked(key: unknown): void {
		const start = this.pending.get(key);
		if (start === undefined) return;
		this.pending.delete(key);
		this.samples.push(Math.max(0, this.now() - start));
		if (this.samples.length > this.maxSamples) this.samples.shift();
	}

	/** Forget a pending seek, e.g. when the element is removed. */
	forget(key: unknown): void {
		this.pending.delete(key);
	}

	takeWindow(): SeekLatencySnapshot {
		const now = this.now();
		let pendingOverOneSecond = 0;
		for (const start of this.pending.values()) {
			if (now - start > 1000) pendingOverOneSecond += 1;
		}
		const sorted = [...this.samples].sort((a, b) => a - b);
		this.samples = [];
		const count = sorted.length;
		if (count === 0) {
			return { count: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, pendingOverOneSecond };
		}
		const at = (fraction: number) =>
			sorted[Math.min(count - 1, Math.max(0, Math.ceil(count * fraction) - 1))];
		return {
			count,
			p50Ms: at(0.5),
			p95Ms: at(0.95),
			maxMs: sorted[count - 1],
			pendingOverOneSecond,
		};
	}
}

export interface DroppedFramesSnapshot {
	dropped: number;
	total: number;
}

interface PlaybackQualityLike {
	droppedVideoFrames: number;
	totalVideoFrames: number;
}

interface QualityReadable {
	getVideoPlaybackQuality?: () => PlaybackQualityLike;
}

/** Reports dropped and presented frames since the previous call. */
export class DroppedFramesTracker {
	private previous = new Map<unknown, PlaybackQualityLike>();

	takeWindow(videos: Iterable<QualityReadable>): DroppedFramesSnapshot {
		const next = new Map<unknown, PlaybackQualityLike>();
		let dropped = 0;
		let total = 0;
		for (const video of videos) {
			const quality = video.getVideoPlaybackQuality?.();
			if (!quality) continue;
			const before = this.previous.get(video);
			// Counters reset when the element loads a new source.
			const baseDropped =
				before && quality.droppedVideoFrames >= before.droppedVideoFrames
					? before.droppedVideoFrames
					: 0;
			const baseTotal =
				before && quality.totalVideoFrames >= before.totalVideoFrames
					? before.totalVideoFrames
					: 0;
			dropped += quality.droppedVideoFrames - baseDropped;
			total += quality.totalVideoFrames - baseTotal;
			next.set(video, {
				droppedVideoFrames: quality.droppedVideoFrames,
				totalVideoFrames: quality.totalVideoFrames,
			});
		}
		this.previous = next;
		return { dropped, total };
	}
}

export interface TimedEntry {
	name: string;
	count: number;
	totalMs: number;
	maxMs: number;
}

const timedStats = new Map<string, TimedEntry>();
let timedClock: Clock = defaultClock;

/** Test hook for the clock used by `timed`. */
export function setTimedClock(clock: Clock | null): void {
	timedClock = clock ?? defaultClock;
}

function recordTimed(name: string, ms: number): void {
	const entry = timedStats.get(name);
	if (entry) {
		entry.count += 1;
		entry.totalMs += ms;
		entry.maxMs = Math.max(entry.maxMs, ms);
	} else {
		timedStats.set(name, { name, count: 1, totalMs: ms, maxMs: ms });
	}
}

/**
 * Time a call (sync or async). When the probe is off this returns `fn()`
 * directly: no clock reads, no allocations beyond the closure the caller made.
 */
export function timed<T>(name: string, fn: () => T): T {
	if (!probeActive) return fn();
	const start = timedClock();
	let result: T;
	try {
		result = fn();
	} catch (error) {
		recordTimed(name, timedClock() - start);
		throw error;
	}
	if (result && typeof (result as { then?: unknown }).then === "function") {
		const promise = result as unknown as Promise<unknown>;
		const finish = () => recordTimed(name, timedClock() - start);
		promise.then(finish, finish);
		return result;
	}
	recordTimed(name, timedClock() - start);
	return result;
}

/** Slowest timed names since the last call, by max duration. Clears the stats. */
export function takeTimedStats(limit = 3): TimedEntry[] {
	const entries = [...timedStats.values()].sort((a, b) => b.maxMs - a.maxMs).slice(0, limit);
	timedStats.clear();
	return entries;
}

export interface ProbeExtras {
	stalls: StallSnapshot;
	seeks: SeekLatencySnapshot;
	dropped: DroppedFramesSnapshot;
	slowest: TimedEntry[];
	mediaElements: number;
	errors?: string[];
}

export function formatProbeExtras(extras: ProbeExtras): string {
	const { stalls, seeks, dropped, slowest, mediaElements } = extras;
	const lines = [
		`stall max ${stalls.maxDriftMs.toFixed(0)}ms  >100 ${stalls.over100}  >500 ${stalls.over500}  >1000 ${stalls.over1000}`,
		seeks.count > 0 || seeks.pendingOverOneSecond > 0
			? `seek n ${seeks.count}  p50 ${seeks.p50Ms.toFixed(0)}ms  p95 ${seeks.p95Ms.toFixed(0)}ms  max ${seeks.maxMs.toFixed(0)}ms  pending>1s ${seeks.pendingOverOneSecond}`
			: "seek none",
		`dropped ${dropped.dropped}/${dropped.total}  media elements ${mediaElements}`,
		slowest.length > 0
			? `slowest: ${slowest.map((entry) => `${entry.name} ${entry.maxMs.toFixed(0)}ms x${entry.count}`).join("  ")}`
			: "slowest: none",
	];
	if (extras.errors && extras.errors.length > 0) {
		lines.push(...extras.errors.map((message) => `error: ${message}`));
	}
	return lines.join("\n");
}
