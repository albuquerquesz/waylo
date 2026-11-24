import { useEffect, useRef, useState } from "react";
import {
	FrameStats,
	formatPerfReport,
	isPerfProbeEnabled,
	setPerfProbeEnabled,
	setRenderCountingEnabled,
	takeRenderCounts,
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
		if (!enabled) return;
		const stats = statsRef.current;
		stats.reset();
		let frame = 0;
		let last = performance.now();
		let lastReport = last;
		let reports = 0;
		const tick = (now: number) => {
			stats.record(now - last);
			last = now;
			if (now - lastReport >= REPORT_INTERVAL_MS) {
				const text = formatPerfReport(
					stats.snapshot(),
					takeRenderCounts(),
					(now - lastReport) / 1000,
				);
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
			setRenderCountingEnabled(false);
		};
	}, [enabled]);

	if (!enabled) return null;
	return (
		<pre className="pointer-events-none fixed bottom-2 left-2 z-[9999] whitespace-pre rounded bg-black/80 px-2 py-1 font-mono text-[10px] leading-tight text-lime-300">
			{report}
		</pre>
	);
}
