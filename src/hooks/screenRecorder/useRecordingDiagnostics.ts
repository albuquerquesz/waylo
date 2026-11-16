import type { Dispatch, SetStateAction } from "react";
import { useCallback } from "react";
import { toast } from "sonner";

type DiagnosticsContext = {
	error?: string;
	outputPath?: string | null;
	fileSizeBytes?: number | null;
	errorCode?: string;
	logFilePath?: string | null;
};

export function useRecordingDiagnostics(setFinalizing: Dispatch<SetStateAction<boolean>>) {
	const notifyFinalizationFailure = useCallback(
		(message: string) => {
			setFinalizing(false);
			toast.error(message, { duration: 10000 });
		},
		[setFinalizing],
	);

	const getDiagnostics = useCallback(
		async (context: string): Promise<DiagnosticsContext | null> => {
			if (typeof window.electronAPI?.getLastNativeCaptureDiagnostics !== "function") {
				return null;
			}

			try {
				const result = await window.electronAPI.getLastNativeCaptureDiagnostics();
				if (!result.success || !result.diagnostics) {
					return null;
				}

				console.warn(`[NativeCaptureDiagnostics:${context}]`, result.diagnostics);
				return result.diagnostics;
			} catch (error) {
				console.warn("Failed to load native capture diagnostics:", error);
				return null;
			}
		},
		[],
	);

	const logCaptureDiagnostics = useCallback(
		async (context: string) => {
			await getDiagnostics(context);
		},
		[getDiagnostics],
	);

	const buildCaptureFailureMessage = useCallback(
		async (context: string, fallbackMessage: string) => {
			const diagnostics = await getDiagnostics(context);
			if (!diagnostics) {
				return fallbackMessage;
			}

			const details: string[] = [];
			if (diagnostics.error) {
				details.push(diagnostics.error);
			}
			if (diagnostics.outputPath && (diagnostics.fileSizeBytes ?? 0) > 0) {
				details.push(`Saved file: ${diagnostics.outputPath}`);
			}
			if (diagnostics.errorCode) {
				details.push(`Code: ${diagnostics.errorCode}`);
			}
			if (diagnostics.logFilePath) {
				details.push(`Log: ${diagnostics.logFilePath}`);
			}

			return details.length > 0
				? `${fallbackMessage} ${details.join(". ")}`
				: fallbackMessage;
		},
		[getDiagnostics],
	);

	return {
		buildCaptureFailureMessage,
		logCaptureDiagnostics,
		notifyFinalizationFailure,
	};
}
