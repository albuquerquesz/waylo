import {
	currentMonitor,
	getCurrentWindow,
	LogicalPosition,
	LogicalSize,
} from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { getRuntimeErrorMessage, toRuntimeError } from "./runtime/runtimeErrors";
import type { RecordingArtifact } from "./runtime/types";
import {
	isTauriRuntime,
	type TauriAudioDevice,
	type TauriRecordingSession,
	tauriApi,
} from "./tauriApi";
import { waylandRuntime } from "./waylandRuntime";

type CompatSource = {
	id: string;
	name: string;
	display_id: string;
	thumbnail: null;
	appIcon: null;
	sourceType: "screen" | "window";
};

const portalSource: CompatSource = {
	id: "screen:linux-portal",
	name: "Linux Portal",
	display_id: "",
	thumbnail: null,
	appIcon: null,
	sourceType: "screen",
};
const portalWindowSource: CompatSource = {
	id: "window:linux-portal",
	name: "Window (Portal)",
	display_id: "",
	thumbnail: null,
	appIcon: null,
	sourceType: "window",
};
const regionSource: CompatSource = {
	id: "region:slurp",
	name: "Region (slurp)",
	display_id: "",
	thumbnail: null,
	appIcon: null,
	sourceType: "screen",
};

let selectedSource: CompatSource = portalSource;
let countdownDelay = 3;
let recordingPreferences = {
	microphoneEnabled: false,
	microphoneDeviceId: undefined as string | undefined,
	systemAudioEnabled: false,
	webcamEnabled: false,
	webcamDeviceId: undefined as string | undefined,
	webcamDeviceLabel: undefined as string | undefined,
};
const RECORDING_PREFERENCES_KEY = "waylo.recordingPreferences";
try {
	const saved = JSON.parse(localStorage.getItem(RECORDING_PREFERENCES_KEY) ?? "null");
	if (saved && typeof saved === "object") {
		recordingPreferences = { ...recordingPreferences, ...saved };
	}
} catch {
	// Preferences are a convenience; fall back to defaults.
}
const sourceListeners = new Set<(source: CompatSource | null) => void>();
const HUD_WINDOW_SIZE = { width: 860, height: 160 };
const EXPERIMENTAL_UPDATES_SETTING_KEY = "waylo.experimentalUpdates";

let lastCaptureDiagnostics: NativeCaptureDiagnostics | null = null;
let recoverableArtifact: RecordingArtifact | null = null;

// Diagnostics the runtime records that explain why a recording ended early.
const STOP_FAILURE_CODES = new Set([
	"media_duration_mismatch",
	"media_output_stalled",
	"media_stalled",
	"media_unexpected_eos",
	"media_pipeline_error",
	"media_clock_lost",
	"finalization_failed",
	"artifact_invalid",
	"artifact_promotion_failed",
]);

/**
 * The native recorder cannot resolve a browser device id, so it gets the label.
 */
async function getCameraLabel(deviceId: string | undefined) {
	if (!deviceId) return undefined;
	const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
	const camera = devices?.find(
		(device) => device.kind === "videoinput" && device.deviceId === deviceId,
	);
	return camera?.label || undefined;
}

/**
 * Records why a stop failed and frees the failed native session, keeping any
 * partial video so the recorder can still open it in the editor.
 */
async function captureStopFailure(error: unknown) {
	const runtimeError = toRuntimeError(error);
	const sessionId = waylandRuntime.getActiveSessionId();
	const session = await waylandRuntime.getSession().catch(() => null);
	const failures = (session?.diagnostics ?? []).filter((diagnostic) =>
		STOP_FAILURE_CODES.has(diagnostic.code),
	);
	const failure = failures[failures.length - 1];
	if (sessionId && session?.state === "failed") {
		try {
			recoverableArtifact = await waylandRuntime.releaseFailedRecording(sessionId);
		} catch (releaseError) {
			console.warn("Failed to release the failed recording session:", releaseError);
		}
	}
	const logFilePath = await waylandRuntime.getLogFilePath().catch(() => null);
	lastCaptureDiagnostics = {
		backend: "wayland-portal",
		phase: "stop",
		timestamp: new Date().toISOString(),
		sourceId: sessionId,
		outputPath: recoverableArtifact?.videoPath ?? session?.artifact?.videoPath ?? null,
		error: failure ? `${runtimeError.message} (${failure.message})` : runtimeError.message,
		errorCode: failure?.code ?? runtimeError.code,
		logFilePath,
	};
	console.error("[NativeCapture] stop failed", {
		error: runtimeError,
		diagnostics: session?.diagnostics,
		recovered: Boolean(recoverableArtifact),
	});
}

function getTauriAppSetting(key: string) {
	try {
		const value = window.localStorage.getItem(key);
		if (value === null) return null;
		return JSON.parse(value) as unknown;
	} catch {
		return null;
	}
}

function setTauriAppSetting(key: string, value: unknown) {
	try {
		if (value === undefined) {
			window.localStorage.removeItem(key);
		} else {
			window.localStorage.setItem(key, JSON.stringify(value));
		}
		return true;
	} catch {
		return false;
	}
}

async function configureTauriHudWindow() {
	if (
		!isTauriRuntime() ||
		new URLSearchParams(window.location.search).get("windowType") !== "hud-overlay"
	) {
		return;
	}

	try {
		const windowHandle = getCurrentWindow();
		const [visible, monitor] = await Promise.all([windowHandle.isVisible(), currentMonitor()]);
		await Promise.all([
			windowHandle.setDecorations(false),
			windowHandle.setResizable(false),
			windowHandle.setAlwaysOnTop(true),
			windowHandle.setSkipTaskbar(true),
			windowHandle.setVisibleOnAllWorkspaces(true),
			windowHandle.setSize(new LogicalSize(HUD_WINDOW_SIZE.width, HUD_WINDOW_SIZE.height)),
		]);

		if (monitor) {
			const x =
				monitor.position.x + Math.round((monitor.size.width - HUD_WINDOW_SIZE.width) / 2);
			const y = monitor.position.y + monitor.size.height - HUD_WINDOW_SIZE.height;
			await windowHandle.setPosition(new LogicalPosition(x, y));
		}
		if (visible) await windowHandle.setFocus();
	} catch (error) {
		console.warn("Failed to configure the Tauri HUD window:", error);
	}
}

function toCaptureSource(source: CompatSource) {
	return source.sourceType === "window" || source.id.startsWith("window:")
		? { kind: "window" as const }
		: { kind: "monitor" as const };
}

async function chooseAudioNode(
	devices: TauriAudioDevice[],
	kind: TauriAudioDevice["kind"],
	preferredId?: string,
) {
	return (
		devices.find((device) => device.kind === kind && device.id === preferredId) ??
		devices.find((device) => device.kind === kind && device.isDefault) ??
		devices.find((device) => device.kind === kind)
	)?.id;
}

async function navigateToWindow(windowType: string) {
	if (isTauriRuntime() && windowType === "editor") {
		await waylandRuntime.openEditorForCurrentSession();
		// Keep the HUD window alive as an independent surface, but remove it
		// from the editor's workspace once the dedicated opaque window is ready.
		// Closing it can be rejected by a native close guard while finalization
		// callbacks are still unwinding; hiding is deterministic and reversible.
		await getCurrentWindow().hide();
		return;
	}

	const url = new URL(window.location.href);
	if (windowType) {
		url.searchParams.set("windowType", windowType);
	} else {
		url.searchParams.delete("windowType");
	}
	window.history.pushState({}, "", url);
	window.dispatchEvent(new PopStateEvent("popstate"));

	if (!isTauriRuntime()) {
		return;
	}

	try {
		const windowHandle = getCurrentWindow();
		await windowHandle.show();
	} catch (error) {
		console.warn("Failed to configure the Tauri editor window:", error);
	}
}

function toBytes(value: ArrayBuffer | Uint8Array) {
	return value instanceof Uint8Array ? value : new Uint8Array(value);
}

export function createTauriWayloBridge() {
	return {
		getPlatform: tauriApi.getPlatform,
		getCaptureCapabilities: tauriApi.getCaptureCapabilities,
		getRuntimeCapabilities: waylandRuntime.getCapabilities,
		getAppVersion: async () => "1.4.0",
		getAppSetting: getTauriAppSetting,
		setAppSetting: setTauriAppSetting,
		getExperimentalUpdatesEnabled: async () =>
			getTauriAppSetting(EXPERIMENTAL_UPDATES_SETTING_KEY) === true,
		setExperimentalUpdatesEnabled: async (enabled: boolean) => ({
			success: setTauriAppSetting(EXPERIMENTAL_UPDATES_SETTING_KEY, enabled),
			enabled,
		}),
		getSelectedSource: async () => selectedSource,
		onSelectedSourceChanged: (callback: (source: CompatSource | null) => void) => {
			sourceListeners.add(callback);
			return () => sourceListeners.delete(callback);
		},
		selectSource: async (source: CompatSource) => {
			selectedSource = source;
			for (const listener of sourceListeners) listener(source);
			return source;
		},
		getSources: async () => [portalSource, portalWindowSource, regionSource],
		showSourceHighlight: async () => ({ success: true }),
		openSourceSelector: async () => undefined,
		getRecordingsDirectory: async () => ({
			success: true,
			path: await tauriApi.getRecordingsDirectory(),
		}),
		chooseRecordingsDirectory: async () => ({ canceled: true, success: false }),
		getHudOverlayMousePassthroughSupported: async () => ({
			success: true,
			supported: false,
		}),
		getHudOverlayCaptureProtection: async () => ({ success: true, enabled: true }),
		setHudOverlayCaptureProtection: async (enabled: boolean) => ({ success: true, enabled }),
		hudOverlayRendererReady: () => {
			void configureTauriHudWindow();
			void getCurrentWindow()
				.isVisible()
				.then((visible) => {
					if (visible) return tauriApi.focusHyprlandWindow();
				})
				.catch((error) => {
					console.warn("Failed to focus the Tauri HUD window:", error);
				});
		},
		hudOverlaySetIgnoreMouse: () => undefined,
		hudOverlaySetSourceSelectionActive: () => undefined,
		hudOverlaySetWebcamPreviewVisible: () => undefined,
		hudOverlayHide: () => {
			void getCurrentWindow().hide();
		},
		hudOverlayClose: () => {
			if (new URLSearchParams(window.location.search).get("windowType") === "hud-overlay") {
				void getCurrentWindow().hide();
			}
		},
		hideOsCursor: async () => ({ success: true }),
		getRecordingAudioLabConfig: async () => ({
			browserMicrophoneProfile: "processed",
			requestedBrowserMicrophoneProfile: null,
		}),
		getCountdownDelay: async () => ({ success: true, delay: countdownDelay }),
		setCountdownDelay: async (delay: number) => {
			countdownDelay = delay;
			return { success: true, delay };
		},
		getRecordingPreferences: async () => ({ success: true, ...recordingPreferences }),
		setRecordingPreferences: async (next: Partial<typeof recordingPreferences>) => {
			recordingPreferences = { ...recordingPreferences, ...next };
			try {
				localStorage.setItem(RECORDING_PREFERENCES_KEY, JSON.stringify(recordingPreferences));
			} catch {
				// ignore storage failures
			}
			return { success: true };
		},
		startCountdown: async (seconds: number) => {
			await new Promise<void>((resolve) =>
				window.setTimeout(resolve, Math.max(0, seconds) * 1000),
			);
			return { success: true, cancelled: false };
		},
		cancelCountdown: async () => ({ success: true }),
		setRecordingState: async () => undefined,
		onRecordingStateChanged: () => () => undefined,
		onRecordingInterrupted: () => () => undefined,
		onStopRecordingFromTray: () => () => undefined,
		startNativeScreenRecording: async (
			source: CompatSource,
			options: {
				capturesSystemAudio?: boolean;
				capturesMicrophone?: boolean;
				microphoneDeviceId?: string;
			} = {},
		) => {
			const devices =
				options.capturesMicrophone || options.capturesSystemAudio
					? await tauriApi.listAudioDevices().catch(() => [])
					: [];
			const config = {
				source:
					source.id === "region:slurp"
						? await tauriApi.selectRegion()
						: toCaptureSource(source),
				fps: 60 as const,
				// The editor renders the cursor from cursor.json so it can apply
				// custom assets, smoothing, and click effects. Do not bake the
				// compositor cursor into the source video as well.
				cursorMode: "hidden" as const,
				// Linux webcam is recorded natively (ffmpeg/V4L2) by the runtime;
				// WebKitGTK's MediaRecorder cannot capture it reliably.
				webcamEnabled: recordingPreferences.webcamEnabled,
				webcamDevice: recordingPreferences.webcamEnabled
					? await getCameraLabel(recordingPreferences.webcamDeviceId)
					: undefined,
				...(options.capturesMicrophone
					? {
							microphoneNode: await chooseAudioNode(
								devices,
								"microphone",
								options.microphoneDeviceId,
							),
						}
					: {}),
				...(options.capturesSystemAudio
					? { systemAudioNode: await chooseAudioNode(devices, "system") }
					: {}),
			};
			try {
				const session = await waylandRuntime.startRecording(config);
				return {
					success: true,
					path: session.artifact?.videoPath,
					microphoneFallbackRequired: false,
				};
			} catch (error) {
				return { success: false, error: getRuntimeErrorMessage(error) };
			}
		},
		stopNativeScreenRecording: async () => {
			lastCaptureDiagnostics = null;
			recoverableArtifact = null;
			try {
				const artifact = await waylandRuntime.stopRecording();
				return { success: true, path: artifact.videoPath, artifact };
			} catch (error) {
				await captureStopFailure(error);
				return { success: false, error: getRuntimeErrorMessage(error) };
			}
		},
		pauseNativeScreenRecording: async () => {
			try {
				await waylandRuntime.pauseRecording();
				return { success: true };
			} catch (error) {
				return { success: false, error: getRuntimeErrorMessage(error) };
			}
		},
		resumeNativeScreenRecording: async () => {
			try {
				await waylandRuntime.resumeRecording();
				return { success: true };
			} catch (error) {
				return { success: false, error: getRuntimeErrorMessage(error) };
			}
		},
		recoverNativeScreenRecording: async () => {
			const artifact = recoverableArtifact;
			recoverableArtifact = null;
			if (!artifact) return { success: false };
			return {
				success: true,
				path: artifact.videoPath,
				message: lastCaptureDiagnostics?.error,
			};
		},
		getLastNativeCaptureDiagnostics: async () => ({
			success: true,
			diagnostics: lastCaptureDiagnostics,
		}),
		deleteRecordingFile: async (path: string) => tauriApi.deleteRecordingFile(path),
		pauseCursorCapture: async () => undefined,
		resumeCursorCapture: async () => undefined,
		setCurrentVideoPath: async (path: string, options?: { preserveProjectPath?: boolean }) => {
			await tauriApi.setCurrentVideoPath(path, options);
			return { success: true };
		},
		getCurrentVideoPath: tauriApi.getCurrentVideoPath,
		setCurrentRecordingSession: async (
			session: TauriRecordingSession,
			options?: { preserveProjectPath?: boolean },
		) => {
			await tauriApi.setCurrentRecordingSession(session, options);
			return { success: true };
		},
		getCurrentRecordingSession: tauriApi.getCurrentRecordingSession,
		getVideoAudioFallbackPaths: tauriApi.getVideoAudioFallbackPaths,
		switchToEditor: async () => navigateToWindow("editor"),
		getLocalMediaUrl: tauriApi.getLocalMediaUrl,
		// These Electron callbacks are optional desktop integrations in the editor.
		// Keep the Tauri runtime mount-safe while the corresponding native features
		// remain unavailable in the Hyprland-only build.
		onWhisperSmallModelDownloadProgress: (_callback: (state: unknown) => void) => () =>
			undefined,
		getWhisperSmallModelStatus: async () => ({
			success: true,
			exists: false,
			path: null,
		}),
		openWhisperExecutablePicker: async () => ({ canceled: true, success: false }),
		openWhisperModelPicker: async () => ({ canceled: true, success: false }),
		downloadWhisperSmallModel: async () => ({
			success: false,
			error: "Whisper model downloads are not available in the Tauri runtime",
		}),
		deleteWhisperSmallModel: async () => ({ success: true }),
		onMenuLoadProject: () => () => undefined,
		onMenuSaveProject: () => () => undefined,
		onMenuSaveProjectAs: () => () => undefined,
		setHasUnsavedChanges: (_hasUnsavedChanges: boolean) => undefined,
		onRequestSaveBeforeClose: (_callback: () => unknown) => () => undefined,
		openVideoFilePicker: async (options?: { includeProjects?: boolean }) => {
			try {
				const selected = await open({
					multiple: false,
					filters: options?.includeProjects
						? [
								{
									name: "Videos & Projects",
									extensions: ["mp4", "mov", "webm", "mkv", "project"],
								},
							]
						: [{ name: "Videos", extensions: ["mp4", "mov", "webm", "mkv"] }],
				});
				if (!selected || Array.isArray(selected)) {
					return { canceled: true, success: false };
				}
				if (selected.toLowerCase().endsWith(".project")) {
					const loaded = await tauriApi.openProjectFileAtPath(selected);
					return {
						success: loaded.success,
						canceled: Boolean(loaded.canceled),
						kind: "project" as const,
						path: loaded.path ?? selected,
						project: loaded.project,
						message: loaded.message ?? undefined,
					};
				}
				return {
					success: true,
					canceled: false,
					kind: "media" as const,
					path: selected,
				};
			} catch (error) {
				const message = getRuntimeErrorMessage(error);
				return { canceled: false, success: false, error: message, message };
			}
		},
		openProjectFileAtPath: tauriApi.openProjectFileAtPath,
		listProjectFiles: tauriApi.listProjectFiles,
		loadCurrentProjectFile: tauriApi.loadCurrentProjectFile,
		saveProjectFile: (
			project: unknown,
			suggestedName?: string,
			existingProjectPath?: string,
			_thumbnailDataUrl?: string | null,
		) => tauriApi.saveProjectFile(project, suggestedName, existingProjectPath),
		saveProjectFileNamed: (
			project: unknown,
			projectName: string,
			_thumbnailDataUrl?: string | null,
			mode?: "rename" | "copy",
		) => tauriApi.saveProjectFileNamed(project, projectName, mode),
		onRecordingSessionChanged: () => () => undefined,
		openExternalUrl: async (url: string) => {
			window.open(url, "_blank", "noopener,noreferrer");
			return { success: true };
		},
		revealInFolder: tauriApi.revealInFolder,
		getCursorTelemetry: tauriApi.getCursorTelemetry,
		openExportStream: tauriApi.openExportStream,
		writeExportStreamChunk: (streamId: string, position: number, chunk: Uint8Array) =>
			tauriApi.writeExportStreamChunk(streamId, position, toBytes(chunk)),
		closeExportStream: tauriApi.closeExportStream,
		saveExportedVideo: async (
			data: ArrayBuffer | Uint8Array,
			fileName: string,
			captionSidecar?: import("./tauriApi").TauriCaptionSidecar,
		) => tauriApi.saveExportedVideo(toBytes(data), fileName, captionSidecar),
		writeExportedVideoToPath: async (
			data: ArrayBuffer | Uint8Array,
			path: string,
			captionSidecar?: import("./tauriApi").TauriCaptionSidecar,
		) => tauriApi.writeExportedVideoToPath(toBytes(data), path, captionSidecar),
		finalizeExportedVideo: async (payload: {
			tempPath: string;
			fileName: string;
			outputPath?: string | null;
			captionSidecar?: import("./tauriApi").TauriCaptionSidecar;
		}) => {
			try {
				return await tauriApi.finalizeExportedVideo(payload);
			} catch (error) {
				const message = getRuntimeErrorMessage(error);
				return { success: false, message, error: message };
			}
		},
		discardExportedTemp: async (tempPath: string) => {
			try {
				return await tauriApi.discardExportedTemp(tempPath);
			} catch (error) {
				return { success: false, error: getRuntimeErrorMessage(error) };
			}
		},
		previewUpdateToast: async () => undefined,
		getAssetBasePath: async () => null,
	};
}

export function installTauriWayloBridge() {
	if (!isTauriRuntime() || typeof window === "undefined" || window.wayloAPI) {
		return;
	}

	Object.defineProperty(window, "wayloAPI", {
		configurable: true,
		enumerable: false,
		value: createTauriWayloBridge(),
		writable: false,
	});
}
