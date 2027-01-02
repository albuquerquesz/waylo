import { useEffect, useState } from "react";
import { type AudioWarning, tauriApi } from "@/lib/tauriApi";

const POLL_MS = 2000;
const RECOVERED_MS = 8000;

export type AudioNotice = {
	source: AudioWarning["source"];
	status: AudioWarning["problem"] | "recovered";
};

/** What to say when an input stops, or is swapped, mid recording, and when it comes back. */
export function useAudioWarnings(recording: boolean) {
	const [notices, setNotices] = useState<AudioNotice[]>([]);
	useEffect(() => {
		if (!recording) return;
		let active = true;
		const recovered = new Map<AudioNotice["source"], number>();
		let previous: AudioWarning[] = [];
		const timer = window.setInterval(() => {
			void tauriApi
				.getAudioWarnings()
				.then((warnings) => {
					if (!active || !warnings) return;
					const now = Date.now();
					for (const { source } of previous) recovered.set(source, now);
					for (const { source } of warnings) recovered.delete(source);
					for (const [source, since] of recovered) {
						if (now - since >= RECOVERED_MS) recovered.delete(source);
					}
					previous = warnings;
					setNotices([
						...warnings.map(({ source, problem }) => ({ source, status: problem })),
						...[...recovered.keys()].map((source) => ({
							source,
							status: "recovered" as const,
						})),
					]);
				})
				.catch(() => undefined);
		}, POLL_MS);
		return () => {
			active = false;
			window.clearInterval(timer);
			setNotices([]);
		};
	}, [recording]);
	return notices;
}
