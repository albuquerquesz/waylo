import { useEffect } from "react";
import { toast } from "sonner";
import { tauriApi } from "@/lib/tauriApi";

const POLL_MS = 2000;
const RECOVERED_MS = 8000;

/** Warns when an input stops being captured mid recording, and when it comes back. */
export function useLostAudioWarning(recording: boolean, t: (key: string) => string) {
	useEffect(() => {
		if (!recording) return;
		const warned = new Set<"microphone" | "system audio">();
		const timer = window.setInterval(() => {
			void tauriApi
				.getLostAudioSources()
				.then((sources) => {
					for (const source of warned) {
						if (sources.includes(source)) continue;
						warned.delete(source);
						// The file still has a gap, so say so instead of just dismissing.
						toast.warning(t("recording.audioRecovered"), {
							duration: RECOVERED_MS,
							id: `lost-audio-${source}`,
						});
					}
					for (const source of sources) {
						if (warned.has(source)) continue;
						warned.add(source);
						toast.error(
							t(
								source === "microphone"
									? "recording.microphoneLost"
									: "recording.systemAudioLost",
							),
							{ duration: Number.POSITIVE_INFINITY, id: `lost-audio-${source}` },
						);
					}
				})
				.catch(() => undefined);
		}, POLL_MS);
		return () => {
			window.clearInterval(timer);
			for (const source of warned) toast.dismiss(`lost-audio-${source}`);
		};
	}, [recording, t]);
}
