import type { TauriCaptureSource } from "../tauriApi";

export type RuntimeErrorCode =
	| "unsupported_environment"
	| "portal_unavailable"
	| "portal_denied"
	| "pipewire_unavailable"
	| "encoder_unavailable"
	| "invalid_config"
	| "invalid_transition"
	| "capture_failed"
	| "finalization_failed"
	| "artifact_invalid"
	| "storage_failed"
	| "backup_failed"
	| "window_failed"
	| "recovery_required";

export type RuntimeError = {
	code: RuntimeErrorCode;
	message: string;
	userAction?: string;
	retryable: boolean;
	details?: Record<string, string>;
};

export type CapabilityStatus = {
	available: boolean;
	reason?: string;
	userAction?: string;
};

export type RuntimeCapabilities = {
	platform: string;
	waylandSession: boolean;
	compositor: string | null;
	compositorSupported: boolean;
	portal: CapabilityStatus;
	pipewire: CapabilityStatus;
	gstreamer: CapabilityStatus;
	h264Encoder: CapabilityStatus;
	monitorCapture: CapabilityStatus;
	windowCapture: CapabilityStatus;
	regionCapture: CapabilityStatus;
	microphone: CapabilityStatus;
	systemAudio: CapabilityStatus;
	cursorTelemetry: CapabilityStatus;
};

export type RecordingConfig = {
	source: TauriCaptureSource;
	fps?: 30 | 60;
	cursorMode?: "embedded" | "metadata" | "hidden";
	microphoneNode?: string;
	systemAudioNode?: string;
	outputDirectory?: string;
	webcamEnabled?: boolean;
	webcamDevice?: string;
};

export type RecordingArtifact = {
	sessionId: string;
	videoPath: string;
	microphonePath?: string;
	systemAudioPath?: string;
	cursorTelemetryPath?: string;
	manifestPath: string;
	webcamPath?: string;
	webcamTimeOffsetMs?: number;
};

export type RecordingSessionState =
	| "idle"
	| "starting"
	| "recording"
	| "paused"
	| "stopping"
	| "completed"
	| "failed"
	| "cancelling"
	| "cancelled";

export type RecordingSession = {
	sessionId: string;
	state: RecordingSessionState;
	config: Record<string, unknown>;
	startedAt?: string;
	artifact?: RecordingArtifact;
	diagnostics: Array<{
		code: string;
		message: string;
		details?: Record<string, string>;
	}>;
};

export type RecoveryCandidate = {
	sessionId: string;
	manifestPath: string;
	state: RecordingSessionState;
	disposition: "recoverable" | "invalid" | "discardable";
	reason: string;
};

export type VideoValidation = {
	sizeBytes: number;
	codec: string;
	width: number;
	height: number;
	durationMs: number;
};
