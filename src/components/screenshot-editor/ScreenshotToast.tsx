import { useEffect, useRef, useState } from "react";
import { useI18n, useScopedT } from "../../contexts/I18nContext";
import { tauriApi } from "../../lib/tauriApi";

const HIDE_MS = 6000;

export default function ScreenshotToast() {
	const params = new URLSearchParams(window.location.search);
	const imagePath = params.get("imagePath") || "";
	const previewPath = params.get("previewPath") || imagePath;
	const t = useScopedT("editor");
	const { t: translate } = useI18n();
	const [url, setUrl] = useState("");
	const [failed, setFailed] = useState(false);
	const closed = useRef(false);
	const timer = useRef<number | null>(null);

	const dismiss = (openEditor: boolean) => {
		if (closed.current) return;
		closed.current = true;
		if (timer.current !== null) window.clearTimeout(timer.current);
		void tauriApi.dismissScreenshotToast(imagePath, openEditor);
	};

	useEffect(() => {
		let active = true;
		const arm = () => {
			if (closed.current) return;
			if (timer.current !== null) window.clearTimeout(timer.current);
			timer.current = window.setTimeout(() => dismiss(false), HIDE_MS);
		};
		const pause = () => {
			if (timer.current !== null) window.clearTimeout(timer.current);
		};
		arm();
		window.addEventListener("pointerenter", pause);
		window.addEventListener("pointerleave", arm);
		void tauriApi.getLocalMediaUrl(previewPath).then((media) => {
			if (!active) return;
			if (media.success && media.url) setUrl(media.url);
			else setFailed(true);
		});
		return () => {
			active = false;
			pause();
			window.removeEventListener("pointerenter", pause);
			window.removeEventListener("pointerleave", arm);
		};
	}, [imagePath, previewPath]);

	return (
		<div className="flex h-full w-full items-stretch bg-transparent p-2">
			<div className="flex w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#202124] text-white shadow-2xl">
				{url ? (
					<img src={url} alt="" className="min-h-0 flex-1 object-contain" />
				) : (
					<p className="flex flex-1 items-center px-3 text-sm">
						{failed ? t("screenshot.loadError") : t("screenshot.copied")}
					</p>
				)}
				<div className="flex items-center justify-between gap-2 px-3 py-2">
					<span className="text-xs text-white/80">{t("screenshot.copied")}</span>
					<div className="flex gap-2">
						<button
							type="button"
							className="rounded-md px-2 py-1 text-xs hover:bg-white/10"
							onClick={() => dismiss(false)}
						>
							{translate("common.close")}
						</button>
						<button
							type="button"
							className="rounded-md bg-white/15 px-2 py-1 text-xs hover:bg-white/25"
							onClick={() => dismiss(true)}
						>
							{t("screenshot.toastEdit", "Editar")}
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}
