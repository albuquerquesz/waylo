import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { tauriApi, type WebCaptureProfile } from "../../lib/tauriApi";

import { WEB_CAPTURE_PROFILES } from "./webCaptureProfiles";

type Phase = "initializing" | "idle" | "opening" | "ready" | "capturing" | "cancelling";

export default function WebCaptureWindow() {
	const t = useScopedT("editor");
	const [url, setUrl] = useState("");
	const [phase, setPhase] = useState<Phase>("initializing");
	const [error, setError] = useState("");
	const [profile, setProfile] = useState<WebCaptureProfile>("desktop");
	const [recapturing, setRecapturing] = useState(false);
	const dimensions = WEB_CAPTURE_PROFILES[profile];
	const epoch = useRef(0);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			epoch.current++;
		};
	}, []);
	const open = useCallback(async (inputUrl: string, captureProfile: WebCaptureProfile) => {
		const current = ++epoch.current;
		setError("");
		setPhase("opening");
		try {
			const preview = await tauriApi.startWebCapture(inputUrl.trim(), captureProfile);
			if (!alive.current || current !== epoch.current) return;
			setUrl(preview.url);
			setPhase("ready");
		} catch (failure) {
			if (!alive.current || current !== epoch.current) return;
			setError(String(failure));
			setPhase("idle");
		}
	}, []);
	useEffect(() => {
		let active = true;
		const initialEpoch = epoch.current;
		void tauriApi
			.getWebCaptureRequest()
			.then((request) => {
				if (!active || epoch.current !== initialEpoch) return;
				if (request) {
					setRecapturing(true);
					setUrl(request.url);
					setProfile(request.profile);
					void open(request.url, request.profile);
				} else setPhase("idle");
			})
			.catch((failure) => {
				if (active && epoch.current === initialEpoch) {
					setError(String(failure));
					setPhase("idle");
				}
			});
		return () => {
			active = false;
		};
	}, [open]);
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
				: phase === "opening" || phase === "initializing"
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
					if (phase === "idle") void open(url, profile);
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
				<p className="text-xs text-foreground/50">
					{profile === "iphone" ? "iPhone" : t("webCapture.desktop")} · {dimensions.width}{" "}
					× {dimensions.height} · {dimensions.density}× · PNG{" "}
					{dimensions.width * dimensions.density} ×{" "}
					{dimensions.height * dimensions.density}
				</p>
				{recapturing && (
					<p className="text-xs text-foreground/65">{t("webCapture.recaptureHelp")}</p>
				)}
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
					{phase === "ready" && !recapturing && (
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
