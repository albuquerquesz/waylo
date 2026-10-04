import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { tauriApi } from "../../lib/tauriApi";

type Phase = "idle" | "opening" | "ready" | "capturing" | "cancelling";

export default function WebCaptureWindow() {
	const t = useScopedT("editor");
	const [url, setUrl] = useState("");
	const [phase, setPhase] = useState<Phase>("idle");
	const [error, setError] = useState("");
	const epoch = useRef(0);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			epoch.current++;
		};
	}, []);
	const open = async () => {
		const current = ++epoch.current;
		setError("");
		setPhase("opening");
		try {
			const preview = await tauriApi.startWebCapture(url.trim());
			if (!alive.current || current !== epoch.current) return;
			setUrl(preview.url);
			setPhase("ready");
		} catch (failure) {
			if (!alive.current || current !== epoch.current) return;
			setError(String(failure));
			setPhase("idle");
		}
	};
	const capture = async () => {
		const current = ++epoch.current;
		setError("");
		setPhase("capturing");
		try {
			await tauriApi.captureWebPage();
			if (alive.current && current === epoch.current) await getCurrentWindow().close();
		} catch (failure) {
			if (!alive.current || current !== epoch.current) return;
			setError(String(failure));
			setPhase("idle");
		}
	};
	const cancel = async (close: boolean) => {
		epoch.current++;
		setPhase("cancelling");
		try {
			await tauriApi.cancelWebCapture();
			if (close) await getCurrentWindow().close();
			else if (alive.current) setPhase("idle");
		} catch (failure) {
			if (alive.current) {
				setError(String(failure));
				setPhase("idle");
			}
		}
	};
	const status =
		phase === "ready"
			? "ready"
			: phase === "capturing"
				? "capturing"
				: phase === "opening"
					? "opening"
					: phase === "cancelling"
						? "cancelling"
						: "help";
	return (
		<main className="flex h-screen flex-col bg-editor-bg p-6 text-foreground/85">
			<h1 className="text-xl font-semibold">{t("webCapture.title")}</h1>
			<form
				className="mt-5 flex min-h-0 flex-1 flex-col gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					if (phase === "idle") void open();
				}}
			>
				<label htmlFor="web-url" className="text-sm font-medium">
					{t("webCapture.url")}
				</label>
				<input
					id="web-url"
					type="url"
					required
					autoComplete="url"
					placeholder="https://"
					value={url}
					disabled={phase !== "idle"}
					onChange={(event) => setUrl(event.target.value)}
					className="w-full rounded-md border border-foreground/15 bg-foreground/5 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60"
				/>
				<p className="text-xs text-foreground/50">1280 × 832 · 2× · PNG 2560 × 1664</p>
				<p role="status" className="text-sm leading-relaxed text-foreground/65">
					{t(`webCapture.${status}`)}
				</p>
				{error && (
					<p
						role="alert"
						className="overflow-auto text-sm text-red-600 dark:text-red-300"
					>
						{error}
					</p>
				)}
				<div className="mt-auto flex flex-wrap justify-end gap-2 pt-3">
					{phase === "ready" && (
						<button
							type="button"
							onClick={() => void cancel(false)}
							className="mr-auto rounded-md px-3 py-2 text-sm hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-blue-400"
						>
							{t("webCapture.changePage")}
						</button>
					)}
					<button
						type="button"
						disabled={phase === "cancelling"}
						onClick={() => void cancel(true)}
						className="rounded-md bg-foreground/10 px-3 py-2 text-sm hover:bg-foreground/15 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-50"
					>
						{t("webCapture.cancel")}
					</button>
					{phase === "ready" ? (
						<button
							type="button"
							onClick={() => void capture()}
							className="rounded-md bg-blue-500 px-4 py-2 text-sm font-medium text-white hover:bg-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400"
						>
							{t("webCapture.capture")}
						</button>
					) : (
						<button
							type="submit"
							disabled={phase !== "idle" || !url.trim()}
							className="rounded-md bg-blue-500 px-4 py-2 text-sm font-medium text-white hover:bg-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-50"
						>
							{t("webCapture.open")}
						</button>
					)}
				</div>
			</form>
		</main>
	);
}
