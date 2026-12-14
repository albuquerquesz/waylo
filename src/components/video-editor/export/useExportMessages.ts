import { useEffect, useMemo, useState } from "react";
import type { useI18n } from "@/contexts/I18nContext";

const DEFAULT_MESSAGE_DURATION_SECONDS = 6;

export type ExportMessage = {
	id: string;
	text: string;
	durationSeconds: number;
};

export function useExportMessages({
	t,
	active,
}: {
	t: ReturnType<typeof useI18n>["t"];
	active: boolean;
}): string | null {
	const [currentIndex, setCurrentIndex] = useState(0);
	const tips = useMemo<ExportMessage[]>(
		() => [
			{
				id: "tip:auto-zooms",
				text: t(
					"editor.exportTips.autoZooms",
					"Tip: Turn off auto-applied zooms in settings",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
			{
				id: "tip:experimental-builds",
				text: t(
					"editor.exportTips.experimentalBuilds",
					"Tip: Try experimental builds by turning on access in settings",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
			{
				id: "tip:cursor-appearance",
				text: t(
					"editor.exportTips.cursorAppearance",
					"Tip: You can customise your cursor appearance",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
		],
		[t],
	);
	const messages = tips;
	const current = messages[currentIndex % messages.length];

	useEffect(() => {
		if (!active || messages.length < 2 || !current) return;
		const timeout = window.setTimeout(
			() => setCurrentIndex((index) => (index + 1) % messages.length),
			current.durationSeconds * 1_000,
		);
		return () => window.clearTimeout(timeout);
	}, [active, current, messages.length]);

	return active ? (current?.text ?? null) : null;
}
