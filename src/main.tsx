import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.tsx";
import { PanelErrorBoundary } from "./components/error/PanelErrorBoundary";
import { I18nProvider } from "./contexts/I18nContext.tsx";
import { ThemeProvider } from "./contexts/ThemeContext.tsx";
import { appErrorRing, installGlobalErrorHandlers } from "./lib/errorRing";
import { installTauriElectronCompat } from "./lib/tauriElectronCompat";
import { isTauriRuntime } from "./lib/tauriApi";
import "./index.css";

installGlobalErrorHandlers(window, appErrorRing);
const isSupportedRuntime = isTauriRuntime();
installTauriElectronCompat();

document.documentElement.dataset.platform = "linux";
const initialWindowType = new URLSearchParams(window.location.search).get("windowType") || "";
if (initialWindowType) {
	document.documentElement.dataset.windowType = initialWindowType;
}
if (initialWindowType === "hud-overlay") {
	document.documentElement.classList.add("hud-overlay-window");
	document.documentElement.style.background = "transparent";
}
if (initialWindowType === "screenshot-toast") {
	document.documentElement.style.background = "transparent";
}
if (initialWindowType === "screenshot-editor") {
	document.documentElement.classList.add("screenshot-editor-window");
}

function UnsupportedRuntime() {
	return (
		<div className="flex h-full w-full items-center justify-center bg-editor-bg px-6 text-foreground">
			<div className="max-w-md rounded-2xl border border-foreground/10 bg-foreground/5 px-6 py-5 text-center shadow-2xl shadow-black/30 backdrop-blur-xl">
				<h1 className="text-xl font-semibold tracking-tight">Hyprland is required</h1>
				<p className="mt-2 text-sm text-foreground/65">
					Waylo runs exclusively as a Tauri desktop app inside a Hyprland
					Wayland session.
				</p>
			</div>
		</div>
	);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
	<React.StrictMode>
		{isSupportedRuntime ? (
			<ThemeProvider>
				<I18nProvider>
					<PanelErrorBoundary name="app" root>
						<App />
					</PanelErrorBoundary>
				</I18nProvider>
			</ThemeProvider>
		) : (
			<UnsupportedRuntime />
		)}
	</React.StrictMode>,
);
