import { invoke } from "@tauri-apps/api/core";
import { toRuntimeError } from "./runtime/runtimeErrors";
import type {
	RecordingArtifact,
	RecordingConfig,
	RecordingSession,
	RecoveryCandidate,
	RuntimeCapabilities,
	VideoValidation,
} from "./runtime/types";
import { isTauriRuntime } from "./tauriApi";

let activeSessionId: string | null = null;

function assertTauriRuntime() {
	if (!isTauriRuntime()) {
		throw toRuntimeError(
			{
				code: "unsupported_environment",
				message: "The Wayland runtime is available only in the desktop application.",
				retryable: false,
			},
			"unsupported_environment",
		);
	}
}

async function runtimeInvoke<T>(command: string, args?: Record<string, unknown>) {
	assertTauriRuntime();
	try {
		return await invoke<T>(command, args);
	} catch (error) {
		throw toRuntimeError(error);
	}
}

function requireActiveSessionId() {
	if (!activeSessionId) {
		throw toRuntimeError(
			{
				code: "invalid_transition",
				message: "There is no active recording session.",
				retryable: false,
			},
			"invalid_transition",
		);
	}
	return activeSessionId;
}

export const waylandRuntime = {
	getCapabilities: () => runtimeInvoke<RuntimeCapabilities>("get_runtime_capabilities"),

	startRecording: async (config: RecordingConfig) => {
		const session = await runtimeInvoke<RecordingSession>("start_runtime_recording", {
			config,
		});
		activeSessionId = session.sessionId;
		return session;
	},

	pauseRecording: async (sessionId = requireActiveSessionId()) =>
		runtimeInvoke<RecordingSession>("pause_runtime_recording", { sessionId }),

	resumeRecording: async (sessionId = requireActiveSessionId()) =>
		runtimeInvoke<RecordingSession>("resume_runtime_recording", { sessionId }),

	stopRecording: async (sessionId = requireActiveSessionId()) => {
		const artifact = await runtimeInvoke<RecordingArtifact>("stop_runtime_recording", {
			sessionId,
		});
		activeSessionId = null;
		return artifact;
	},

	cancelRecording: async (sessionId = requireActiveSessionId()) => {
		await runtimeInvoke<void>("cancel_runtime_recording", { sessionId });
		activeSessionId = null;
	},

	getSession: () => runtimeInvoke<RecordingSession>("get_runtime_recording_session"),

	/** Frees a session whose stop failed; resolves to the partial artifact if one survived. */
	releaseFailedRecording: async (sessionId = requireActiveSessionId()) => {
		const artifact = await runtimeInvoke<RecordingArtifact | null>("release_failed_recording", {
			sessionId,
		});
		activeSessionId = null;
		return artifact;
	},

	getLogFilePath: () => runtimeInvoke<string | null>("get_log_file_path"),

	getRecoveryCandidates: () => runtimeInvoke<RecoveryCandidate[]>("scan_recording_recovery"),

	recoverRecording: (sessionId: string) =>
		runtimeInvoke<RecordingArtifact>("recover_recording", { sessionId }),

	discardRecovery: (sessionId: string) =>
		runtimeInvoke<void>("discard_recording_recovery", { sessionId }),

	validateArtifact: (videoPath: string) =>
		runtimeInvoke<VideoValidation>("validate_recording_artifact", { videoPath }),

	openEditor: async (artifact: RecordingArtifact) => {
		await runtimeInvoke<void>("open_editor_window", { artifact });
	},

	openEditorForCurrentSession: async () => {
		const currentProjectPath = await runtimeInvoke<string | null>("get_current_project_path");
		if (currentProjectPath) {
			await runtimeInvoke<void>("open_editor_window", { artifact: null });
			return;
		}
		const session = await waylandRuntime.getSession().catch(() => null);
		if (session?.artifact) {
			await waylandRuntime.openEditor(session.artifact);
			return;
		}
		// Manual video/project opens use the legacy current-session store while
		// they converge on the same dedicated opaque editor window.
		await runtimeInvoke<void>("open_editor_window", { artifact: null });
	},

	getActiveSessionId: () => activeSessionId,
};

export type WaylandRuntime = typeof waylandRuntime;
