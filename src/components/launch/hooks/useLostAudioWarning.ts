import { useEffect } from "react";
import { toast } from "sonner";
import { tauriApi } from "@/lib/tauriApi";

const POLL_MS = 2000;

/** Warns once per input when it stops being captured in the middle of a recording. */
export function useLostAudioWarning(recording: boolean, t: (key: string) => string) {
	useEffect(() => {
		if (!recording) return;
		const warned = new Set<string>();
		const timer = window.setInterval(() => {
			void tauriApi
				.getLostAudioSources()
				.then((sources) => {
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
