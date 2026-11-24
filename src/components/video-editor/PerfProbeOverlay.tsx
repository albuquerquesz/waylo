import { useEffect, useRef, useState } from "react";
import { appErrorRing } from "@/lib/errorRing";
import {
	DroppedFramesTracker,
	FrameStats,
	formatPerfReport,
	formatProbeExtras,
	isPerfProbeEnabled,
	SeekLatencyTracker,
	StallDetector,
	setPerfProbeActive,
	setPerfProbeEnabled,
	setRenderCountingEnabled,
	takeRenderCounts,
	takeTimedStats,
} from "@/lib/perfProbe";

const REPORT_INTERVAL_MS = 1000;
const CONSOLE_EVERY_N_REPORTS = 5;

function readStorage(): Storage | null {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

/**
 * Opt-in debug overlay with frame times and React render rates. Renders
 * nothing unless enabled (see lib/perfProbe.ts); toggle with Ctrl+Alt+Shift+P.
 */
export function PerfProbeOverlay() {
	const [enabled, setEnabled] = useState(() =>
		isPerfProbeEnabled(window.location.search, readStorage()),
	);
	const [report, setReport] = useState("collecting...");
	const statsRef = useRef(new FrameStats());

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.ctrlKey && event.altKey && event.shiftKey && event.code === "KeyP") {
				event.preventDefault();
				setEnabled((current) => {
					setPerfProbeEnabled(readStorage(), !current);
					return !current;
				});
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	useEffect(() => {
		setRenderCountingEnabled(enabled);
		setPerfProbeActive(enabled);
		if (!enabled) return;
		const stats = statsRef.current;
		stats.reset();
		const stalls = new StallDetector();
		const seeks = new SeekLatencyTracker();
		const dropped = new DroppedFramesTracker();
		stalls.start();
		// `seeking` and `seeked` do not bubble, so listen in the capture phase.
		const onSeeking = (event: Event) => seeks.seeking(event.target);
		const onSeeked = (event: Event) => seeks.seeked(event.target);
		document.addEventListener("seeking", onSeeking, true);
		document.addEventListener("seeked", onSeeked, true);
		let frame = 0;
		let last = performance.now();
		let lastReport = last;
		let reports = 0;
		const tick = (now: number) => {
			stats.record(now - last);
			last = now;
			if (now - lastReport >= REPORT_INTERVAL_MS) {
				const media = document.querySelectorAll("video, audio");
				const text = [
					formatPerfReport(
						stats.snapshot(),
						takeRenderCounts(),
						(now - lastReport) / 1000,
					),
					formatProbeExtras({
						stalls: stalls.takeWindow(),
						seeks: seeks.takeWindow(),
						dropped: dropped.takeWindow(document.querySelectorAll("video")),
						slowest: takeTimedStats(),
						mediaElements: media.length,
						errors: appErrorRing
							.latest(2)
							.map(
								(entry) =>
									`${entry.source}${entry.count > 1 ? ` x${entry.count}` : ""} ${entry.message.slice(0, 80)}`,
							),
					}),
				].join("\n");
				lastReport = now;
				setReport(text);
				reports += 1;
				if (reports % CONSOLE_EVERY_N_REPORTS === 0) {
					console.info(`[waylo-perf]\n${text}`);
				}
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => {
			cancelAnimationFrame(frame);
			stalls.stop();
			document.removeEventListener("seeking", onSeeking, true);
			document.removeEventListener("seeked", onSeeked, true);
			setRenderCountingEnabled(false);
			setPerfProbeActive(false);
		};
	}, [enabled]);

	if (!enabled) return null;
	return (
		<pre className="pointer-events-none fixed bottom-2 left-2 z-[9999] whitespace-pre rounded bg-black/80 px-2 py-1 font-mono text-[10px] leading-tight text-lime-300">
			{report}
		</pre>
	);
}
