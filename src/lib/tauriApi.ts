import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { isPerfProbeActive, timed } from "./perfProbe";

// Wraps every IPC call so the opt-in perf probe can list the slowest commands.
// With the probe off this adds one boolean check and calls straight through.
const invoke = ((command: string, ...rest: unknown[]) => {
	const call = () =>
		(tauriInvoke as (command: string, ...args: unknown[]) => Promise<unknown>)(
			command,
			...rest,
		);
	return isPerfProbeActive() ? timed(`ipc:${command}`, call) : call();
}) as typeof tauriInvoke;

/** `not_ours`: something else was copied since, so the clipboard was left alone. */
export type ClipboardUpdate = "replaced" | "not_ours" | "failed";

export type AudioWarning = {
	source: "microphone" | "system audio";
	/** `switched`: the sound server moved the recording to another input. */
	problem: "stopped" | "switched";
};

export type TauriCaptureSource =
	| { kind: "monitor" }
	| { kind: "window" }
	| { kind: "region"; x: number; y: number; width: number; height: number };

export type TauriRecordingConfig = {
	source: TauriCaptureSource;
	fps?: 30 | 60;
	cursorMode?: "embedded" | "metadata" | "hidden";
	microphoneNode?: string;
	systemAudioNode?: string;
	outputDirectory?: string;
	webcamEnabled?: boolean;
	webcamDevice?: string;
};

export type TauriAudioDevice = {
	id: string;
	name: string;
	kind: "microphone" | "system";
	isDefault: boolean;
};

export type TauriRecordingStatus = {
	sessionId: string;
	state:
		| "starting"
		| "recording"
		| "paused"
		| "stopping"
		| "completed"
		| "failed"
		| "cancelling"
		| "cancelled";
	videoPath: string;
	microphonePath?: string | null;
	systemAudioPath?: string | null;
	startedAtMs: number;
	elapsedMs: number;
	frameRate: number;
	source: TauriCaptureSource;
};

export type TauriCaptureCapabilities = {
	platform: "linux";
	portalAvailable: boolean;
	pipewireAvailable: boolean;
	gstreamerAvailable: boolean;
	hyprland: boolean;
	monitor: boolean;
	window: boolean;
	region: boolean;
	microphone: boolean;
	systemAudio: boolean;
	cursorPolling: boolean;
	cursorMetadata: boolean;
	telemetryPlugin: boolean;
};

export type TauriRecordingSession = {
	videoPath: string;
	webcamPath?: string | null;
	timeOffsetMs?: number | null;
	hideOverlayCursorByDefault?: boolean | null;
	showOverlayCursorByDefault?: boolean | null;
};

export type TauriCursorTelemetryPoint = {
	timeMs: number;
	cx: number;
	cy: number;
	visible?: boolean;
	interactionType?: string;
	cursorType?: string;
};

export type TauriProjectResult = {
	success: boolean;
	path?: string | null;
	project?: unknown;
	projectId?: string | null;
	canceled?: boolean;
	message?: string | null;
};

export type ScreenshotAnnotation = {
	id: string;
	type: "rectangle" | "ellipse" | "arrow" | "pen" | "highlighter" | "blur" | "text";
	x: number;
	y: number;
	width: number;
	height: number;
	points?: Array<{ x: number; y: number }>;
	text?: string;
	color?: string;
};

export type WebCaptureProfile = "desktop" | "iphone";

export type ScreenshotDocument = {
	version: 1;
	source: { path: string; width: number; height: number };
	capture?: {
		kind: "web";
		profile?: WebCaptureProfile;
		url: string;
		viewport: { width: number; height: number };
		density: number;
	};
	export?: { width: 1920 | null };
	frame: {
		padding: number;
		radius: number;
		shadow: number;
		background:
			| { kind: "solid"; color: string }
			| { kind: "gradient"; from: string; to: string; angle: number }
			| { kind: "image"; src: string };
		tilt?: { x: number; y: number; z: number };
		/** Legacy field from builds with device frames. Ignored and dropped on load. */
		device?: unknown;
	};
	annotations: ScreenshotAnnotation[];
};

export type WebCaptureRequest = {
	url: string;
	profile: WebCaptureProfile;
	frame: ScreenshotDocument["frame"];
	export?: ScreenshotDocument["export"];
};

export type TauriCaptionSidecar = {
	format: "srt" | "vtt" | "both";
	cues: Array<{
		startMs: number;
		endMs: number;
		text: string;
	}>;
};

export type TauriApi = {
	getPlatform: () => Promise<string>;
	focusHyprlandWindow: () => Promise<void>;
	getCaptureCapabilities: () => Promise<TauriCaptureCapabilities>;
	listAudioDevices: () => Promise<TauriAudioDevice[]>;
	getRecordingStatus: () => Promise<TauriRecordingStatus | null>;
	/** `null` while the recording is busy, for example pausing. */
	getAudioWarnings: () => Promise<AudioWarning[] | null>;
	takePendingRecordingToggles: () => Promise<number>;
	setTrayRecordingStatus: (
		recording: boolean,
		busy: boolean,
		finalizing: boolean,
	) => Promise<void>;
	startRecording: (config: TauriRecordingConfig) => Promise<TauriRecordingStatus>;
	pauseRecording: () => Promise<TauriRecordingStatus>;
	resumeRecording: () => Promise<TauriRecordingStatus>;
	stopRecording: () => Promise<TauriRecordingStatus>;
	cancelRecording: () => Promise<void>;
	sampleHyprlandCursor: () => Promise<{ x: number; y: number; sampledAtMs: number }>;
	getRecordingsDirectory: () => Promise<string>;
	setCurrentVideoPath: (
		path: string,
		options?: { preserveProjectPath?: boolean },
	) => Promise<void>;
	getCurrentVideoPath: () => Promise<{ success: boolean; path?: string | null }>;
	setCurrentRecordingSession: (
		session: TauriRecordingSession,
		options?: { preserveProjectPath?: boolean },
	) => Promise<void>;
	getCurrentRecordingSession: () => Promise<{
		success: boolean;
		session?: TauriRecordingSession | null;
	}>;
	getVideoAudioFallbackPaths: (videoPath: string) => Promise<{
		success: boolean;
		paths?: string[];
		startDelayMsByPath?: Record<string, number>;
		error?: string;
	}>;
	deleteRecordingFile: (path: string) => Promise<void>;
	selectRegion: () => Promise<Extract<TauriCaptureSource, { kind: "region" }>>;
	revealInFolder: (
		path: string,
	) => Promise<{ success: boolean; error?: string; message?: string }>;
	getCursorTelemetry: (videoPath: string) => Promise<{
		success: boolean;
		samples: TauriCursorTelemetryPoint[];
	}>;
	openExportStream: (options?: { extension?: string }) => Promise<{
		success: boolean;
		streamId?: string;
		tempPath?: string;
		error?: string;
	}>;
	writeExportStreamChunk: (
		streamId: string,
		position: number,
		chunk: Uint8Array,
	) => Promise<{
		success: boolean;
		error?: string;
	}>;
	closeExportStream: (
		streamId: string,
		options?: { abort?: boolean },
	) => Promise<{
		success: boolean;
		tempPath?: string;
		bytesWritten?: number;
		error?: string;
	}>;
	finalizeExportedVideo: (payload: {
		tempPath: string;
		fileName: string;
		outputPath?: string | null;
		captionSidecar?: TauriCaptionSidecar;
	}) => Promise<{
		success: boolean;
		path?: string;
		canceled?: boolean;
		message?: string;
		error?: string;
	}>;
	discardExportedTemp: (tempPath: string) => Promise<{
		success: boolean;
		error?: string;
	}>;
	saveExportedVideo: (
		bytes: Uint8Array,
		fileName: string,
		captionSidecar?: TauriCaptionSidecar,
	) => Promise<{
		success: boolean;
		path?: string;
		message?: string;
		canceled?: boolean;
	}>;
	writeExportedVideoToPath: (
		bytes: Uint8Array,
		path: string,
		captionSidecar?: TauriCaptionSidecar,
	) => Promise<{
		success: boolean;
		path?: string;
		message?: string;
		canceled?: boolean;
	}>;
	saveProjectFile: (
		project: unknown,
		suggestedName?: string,
		existingProjectPath?: string,
	) => Promise<TauriProjectResult>;
	saveProjectFileNamed: (
		project: unknown,
		projectName: string,
		mode?: "rename" | "copy",
	) => Promise<TauriProjectResult>;
	loadCurrentProjectFile: () => Promise<TauriProjectResult>;
	openProjectFileAtPath: (path: string) => Promise<TauriProjectResult>;
	listProjectFiles: () => Promise<{
		success: boolean;
		projectsDir?: string;
		entries: Array<{
			path: string;
			name: string;
			updatedAt: number;
			thumbnailPath: string | null;
			isCurrent: boolean;
			isInProjectsDirectory: boolean;
		}>;
	}>;
	getLocalMediaUrl: (path: string) => Promise<{ success: boolean; url: string }>;
	dismissScreenshotToast: (imagePath: string, openEditor: boolean) => Promise<void>;
	loadScreenshotDocument: (path: string) => Promise<ScreenshotDocument>;
	saveScreenshotDocument: (path: string, document: ScreenshotDocument) => Promise<void>;
	copyScreenshotPng: (bytes: Uint8Array, originalPath: string) => Promise<void>;
	replaceCopiedScreenshotPng: (
		bytes: Uint8Array,
		originalPath: string,
	) => Promise<ClipboardUpdate>;
	copyScreenshotBackground: (sidecarPath: string, sourcePath: string) => Promise<string>;
	exportScreenshotPng: (bytes: Uint8Array, path: string) => Promise<string>;
	prepareScreenshotPng: (bytes: Uint8Array, width: 1920) => Promise<Uint8Array>;
	startWebCapture: (
		url: string,
		profile?: WebCaptureProfile,
	) => Promise<{
		url: string;
		width: number;
		height: number;
		density: number;
		profile: WebCaptureProfile;
	}>;
	openWebRecapture: (request: WebCaptureRequest) => Promise<void>;
	getWebCaptureRequest: () => Promise<WebCaptureRequest | null>;
	captureWebPage: () => Promise<{
		original_path: string;
		sidecar_path: string;
		width: number;
		height: number;
	}>;
	cancelWebCapture: () => Promise<void>;
};

export const isTauriRuntime = (): boolean => {
	if (typeof window === "undefined") {
		return false;
	}

	return (
		"__TAURI_INTERNALS__" in window ||
		window.location.protocol === "tauri:" ||
		window.location.hostname === "tauri.localhost"
	);
};

export const tauriApi: TauriApi = {
	getPlatform: () => invoke("get_platform"),
	focusHyprlandWindow: () => invoke("focus_hyprland_window"),
	getCaptureCapabilities: () => invoke("get_capture_capabilities"),
	listAudioDevices: () => invoke("list_audio_devices"),
	getRecordingStatus: () => invoke("get_recording_status"),
	getAudioWarnings: () => invoke("get_audio_warnings"),
	takePendingRecordingToggles: () => invoke("take_pending_recording_toggles"),
	setTrayRecordingStatus: (recording, busy, finalizing) =>
		invoke("set_tray_recording_status", { recording, busy, finalizing }),
	startRecording: (config) => invoke("start_recording", { config }),
	pauseRecording: () => invoke("pause_recording"),
	resumeRecording: () => invoke("resume_recording"),
	stopRecording: () => invoke("stop_recording"),
	cancelRecording: () => invoke("cancel_recording"),
	sampleHyprlandCursor: () => invoke("sample_hyprland_cursor"),
	getRecordingsDirectory: () => invoke("get_recordings_directory"),
	setCurrentVideoPath: (path, options) =>
		invoke("set_current_video_path", {
			path,
			preserveProjectPath: options?.preserveProjectPath,
		}),
	getCurrentVideoPath: () => invoke("get_current_video_path"),
	setCurrentRecordingSession: (session, options) =>
		invoke("set_current_recording_session", {
			session,
			preserveProjectPath: options?.preserveProjectPath,
		}),
	getCurrentRecordingSession: () => invoke("get_current_recording_session"),
	getVideoAudioFallbackPaths: (videoPath) =>
		invoke("get_video_audio_fallback_paths", { videoPath }),
	deleteRecordingFile: (path) => invoke("delete_recording_file", { path }),
	selectRegion: () => invoke("select_region"),
	revealInFolder: (path) => invoke("reveal_in_folder", { path }),
	getCursorTelemetry: (videoPath) => invoke("get_cursor_telemetry", { videoPath }),
	openExportStream: (options) => invoke("open_export_stream", { extension: options?.extension }),
	writeExportStreamChunk: (streamId, position, chunk) =>
		invoke("write_export_stream_chunk", chunk, {
			headers: {
				"x-waylo-stream-id": encodeURIComponent(streamId),
				"x-waylo-position": String(position),
			},
		}),
	closeExportStream: (streamId, options) =>
		invoke("close_export_stream", { streamId, abort: options?.abort }),
	finalizeExportedVideo: (payload) => invoke("finalize_exported_video", { payload }),
	discardExportedTemp: (tempPath) => invoke("discard_exported_temp", { tempPath }),
	// Exported video bytes travel as a raw IPC body; JSON number arrays exhaust webview RAM.
	saveExportedVideo: (bytes, fileName, captionSidecar) =>
		invoke("save_exported_video", bytes, {
			headers: {
				"x-waylo-file-name": encodeURIComponent(fileName),
				...(captionSidecar
					? {
							"x-waylo-caption-sidecar": encodeURIComponent(
								JSON.stringify(captionSidecar),
							),
						}
					: {}),
			},
		}),
	writeExportedVideoToPath: (bytes, path, captionSidecar) =>
		invoke("write_exported_video_to_path", bytes, {
			headers: {
				"x-waylo-path": encodeURIComponent(path),
				...(captionSidecar
					? {
							"x-waylo-caption-sidecar": encodeURIComponent(
								JSON.stringify(captionSidecar),
							),
						}
					: {}),
			},
		}),
	saveProjectFile: (project, suggestedName, existingProjectPath) =>
		invoke("save_project_file", { project, suggestedName, existingProjectPath }),
	saveProjectFileNamed: (project, projectName, mode) =>
		invoke("save_project_file_named", { project, projectName, mode }),
	loadCurrentProjectFile: () => invoke("load_current_project_file"),
	openProjectFileAtPath: (path) => invoke("open_project_file_at_path", { path }),
	listProjectFiles: () => invoke("list_project_files"),
	getLocalMediaUrl: async (path) => {
		try {
			return await invoke<{ success: boolean; url: string }>("get_local_media_url", { path });
		} catch {
			return { success: false, url: "" };
		}
	},
	dismissScreenshotToast: (imagePath, openEditor) =>
		invoke("dismiss_screenshot_toast", { imagePath, openEditor }),
	loadScreenshotDocument: (path) => invoke("load_screenshot_document", { path }),
	saveScreenshotDocument: (path, document) =>
		invoke("save_screenshot_document", { path, document }),
	// PNG bytes travel as a raw IPC body; JSON number arrays stall the webview.
	copyScreenshotPng: (bytes, originalPath) =>
		invoke("copy_screenshot_png", bytes, {
			headers: { "x-waylo-path": encodeURIComponent(originalPath) },
		}),
	replaceCopiedScreenshotPng: (bytes, originalPath) =>
		invoke("replace_copied_screenshot_png", bytes, {
			headers: { "x-waylo-path": encodeURIComponent(originalPath) },
		}),
	copyScreenshotBackground: (sidecarPath, sourcePath) =>
		invoke("copy_screenshot_background", { sidecarPath, sourcePath }),
	exportScreenshotPng: (bytes, path) =>
		invoke("export_screenshot_png", bytes, {
			headers: { "x-waylo-path": encodeURIComponent(path) },
		}),
	prepareScreenshotPng: async (bytes, width) =>
		new Uint8Array(
			await invoke<ArrayBuffer>("prepare_screenshot_png", bytes, {
				headers: { "x-waylo-width": String(width) },
			}),
		),
	startWebCapture: (url, profile = "desktop") => invoke("start_web_capture", { url, profile }),
	openWebRecapture: (request) => invoke("open_web_recapture", { request }),
	getWebCaptureRequest: () => invoke("get_web_capture_request"),
	captureWebPage: () => invoke("capture_web_page"),
	cancelWebCapture: () => invoke("cancel_web_capture"),
};
