import { WarningIcon } from "@phosphor-icons/react";
import { useScopedT } from "@/contexts/I18nContext";
import type { AudioNotice } from "./hooks/useAudioWarnings";
import styles from "./LaunchWindow.module.css";

const MESSAGES = {
	microphone: {
		stopped: "recording.microphoneLost",
		switched: "recording.microphoneSwitched",
		recovered: "recording.audioRecovered",
	},
	"system audio": {
		stopped: "recording.systemAudioLost",
		switched: "recording.systemAudioSwitched",
		recovered: "recording.audioRecovered",
	},
} as const;

/** Sits above the bar, in the free part of the window, so it never covers a button. */
export function AudioNotices({ notices }: { notices: AudioNotice[] }) {
	const t = useScopedT("launch");
	const keys = new Set(notices.map(({ source, status }) => MESSAGES[source][status]));
	if (keys.size === 0) return null;
	return (
		<div role="alert" className={`${styles.audioNotices} launch-theme`}>
			{[...keys].map((key) => (
				<p key={key}>
					<WarningIcon size={13} weight="fill" aria-hidden="true" />
					{t(key)}
				</p>
			))}
		</div>
	);
}
