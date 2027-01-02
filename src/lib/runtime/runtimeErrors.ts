import type { RuntimeError, RuntimeErrorCode } from "./types";

const knownCodes = new Set<RuntimeErrorCode>([
	"unsupported_environment",
	"portal_unavailable",
	"portal_denied",
	"pipewire_unavailable",
	"encoder_unavailable",
	"invalid_config",
	"invalid_transition",
	"capture_failed",
	"finalization_failed",
	"artifact_invalid",
	"storage_failed",
	"backup_failed",
	"window_failed",
	"recovery_required",
]);

export function isRuntimeError(value: unknown): value is RuntimeError {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Partial<RuntimeError>;
	return (
		typeof candidate.code === "string" &&
		knownCodes.has(candidate.code as RuntimeErrorCode) &&
		typeof candidate.message === "string" &&
		typeof candidate.retryable === "boolean"
	);
}

export type SaveFailure = "full" | "permission" | "other";

/** Why a file could not be written, to ask the person for the right thing. */
export function getSaveFailure(error: unknown): SaveFailure {
	const reason = isRuntimeError(error) ? error.details?.reason : undefined;
	if (reason === "disk_full") return "full";
	if (reason === "permission_denied") return "permission";
	return "other";
}

/** Whether the error comes from writing a file, or from copying the original first. */
export function isStorageError(error: unknown) {
	return isRuntimeError(error) && ["storage_failed", "backup_failed"].includes(error.code);
}

export function toRuntimeError(error: unknown, fallbackCode: RuntimeErrorCode = "capture_failed") {
	if (isRuntimeError(error)) return error;

	if (typeof error === "string") {
		try {
			const parsed: unknown = JSON.parse(error);
			if (isRuntimeError(parsed)) return parsed;
		} catch {
			// Tauri can return a plain string for old commands. Keep it safe and useful.
		}
		return {
			code: fallbackCode,
			message: error || "The recording operation failed.",
			retryable: true,
		} satisfies RuntimeError;
	}

	if (error instanceof Error && error.message) {
		return {
			code: fallbackCode,
			message: error.message,
			retryable: true,
		} satisfies RuntimeError;
	}

	return {
		code: fallbackCode,
		message: "The recording operation failed.",
		retryable: true,
	} satisfies RuntimeError;
}

export function getRuntimeErrorMessage(
	error: unknown,
	fallback = "The recording operation failed.",
) {
	const runtimeError = toRuntimeError(error);
	if (!runtimeError.message) return fallback;
	return runtimeError.userAction
		? `${runtimeError.message} ${runtimeError.userAction}`
		: runtimeError.message;
}
