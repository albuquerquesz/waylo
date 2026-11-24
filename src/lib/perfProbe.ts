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
