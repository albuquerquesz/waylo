import { useCallback, useEffect, useRef, useState } from "react";
import {
	BrowserMicrophoneProfile,
	DEFAULT_BROWSER_MICROPHONE_PROFILE,
	normalizeBrowserMicrophoneProfile,
} from "./shared";

export function useRecordingPreferences() {
	const [microphoneEnabled, setMicrophoneEnabled] = useState(false);
	const [microphoneDeviceId, setMicrophoneDeviceId] = useState<string | undefined>(undefined);
	const [systemAudioEnabled, setSystemAudioEnabled] = useState(false);
	const [webcamEnabled, setWebcamEnabled] = useState(false);
	const [webcamDeviceId, setWebcamDeviceId] = useState<string | undefined>(undefined);
	const [webcamDeviceLabel, setWebcamDeviceLabel] = useState<string | undefined>(undefined);
	const [countdownDelay, setCountdownDelayState] = useState(3);
	const browserMicrophoneProfile = useRef<BrowserMicrophoneProfile>(
		DEFAULT_BROWSER_MICROPHONE_PROFILE,
	);
	const requestedBrowserMicrophoneProfile = useRef<string | null>(null);
	const countdownDelayLoaded = useRef(false);
	const recordingPrefsLoaded = useRef(false);

	useEffect(() => {
		if (typeof window.wayloAPI?.getRecordingAudioLabConfig !== "function") {
			return;
		}

		void (async () => {
			const result = await window.wayloAPI.getRecordingAudioLabConfig();
			browserMicrophoneProfile.current = normalizeBrowserMicrophoneProfile(
				result.browserMicrophoneProfile,
			);
			requestedBrowserMicrophoneProfile.current =
				result.requestedBrowserMicrophoneProfile ?? null;
			console.info("Browser microphone profile:", browserMicrophoneProfile.current);
		})();
	}, []);

	useEffect(() => {
		if (countdownDelayLoaded.current) return;
		countdownDelayLoaded.current = true;

		void (async () => {
			const result = await window.wayloAPI.getCountdownDelay();
			if (result.success && typeof result.delay === "number") {
				setCountdownDelayState(result.delay);
			}
		})();
	}, []);

	useEffect(() => {
		if (recordingPrefsLoaded.current) return;
		recordingPrefsLoaded.current = true;

		void (async () => {
			const result = await window.wayloAPI.getRecordingPreferences();
			if (!result.success) return;

			setMicrophoneEnabled(result.microphoneEnabled);
			if (result.microphoneDeviceId) setMicrophoneDeviceId(result.microphoneDeviceId);
			setSystemAudioEnabled(result.systemAudioEnabled);
			setWebcamEnabled(result.webcamEnabled);
			if (result.webcamDeviceId) setWebcamDeviceId(result.webcamDeviceId);
			if (result.webcamDeviceLabel) setWebcamDeviceLabel(result.webcamDeviceLabel);
		})();
	}, []);

	const setCountdownDelay = useCallback((delay: number) => {
		setCountdownDelayState(delay);
		void window.wayloAPI.setCountdownDelay(delay);
	}, []);

	const persistMicrophoneEnabled = useCallback((enabled: boolean) => {
		setMicrophoneEnabled(enabled);
		void window.wayloAPI.setRecordingPreferences({ microphoneEnabled: enabled });
	}, []);

	const persistMicrophoneDeviceId = useCallback((deviceId: string | undefined) => {
		setMicrophoneDeviceId(deviceId);
		void window.wayloAPI.setRecordingPreferences({ microphoneDeviceId: deviceId });
	}, []);

	const persistSystemAudioEnabled = useCallback((enabled: boolean) => {
		setSystemAudioEnabled(enabled);
		void window.wayloAPI.setRecordingPreferences({ systemAudioEnabled: enabled });
	}, []);

	const persistWebcamEnabled = useCallback((enabled: boolean) => {
		setWebcamEnabled(enabled);
		void window.wayloAPI.setRecordingPreferences({ webcamEnabled: enabled });
	}, []);

	// The label is only passed when the user picks a camera, so a fallback never replaces it.
	const persistWebcamDeviceId = useCallback((deviceId: string | undefined, label?: string) => {
		setWebcamDeviceId(deviceId);
		if (label) setWebcamDeviceLabel(label);
		void window.wayloAPI.setRecordingPreferences({
			webcamDeviceId: deviceId,
			...(label ? { webcamDeviceLabel: label } : {}),
		});
	}, []);

	return {
		microphoneEnabled,
		microphoneDeviceId,
		systemAudioEnabled,
		webcamEnabled,
		webcamDeviceId,
		webcamDeviceLabel,
		countdownDelay,
		browserMicrophoneProfile,
		requestedBrowserMicrophoneProfile,
		setMicrophoneEnabled: persistMicrophoneEnabled,
		setMicrophoneDeviceId: persistMicrophoneDeviceId,
		setSystemAudioEnabled: persistSystemAudioEnabled,
		setWebcamEnabled: persistWebcamEnabled,
		setWebcamDeviceId: persistWebcamDeviceId,
		setCountdownDelay,
	};
}
