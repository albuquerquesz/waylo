// @vitest-environment happy-dom
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { type AudioWarning, tauriApi } from "@/lib/tauriApi";
import HudWindow from "./HudWindow";

const mocks = vi.hoisted(() => ({ recorder: { recording: true, toggleRecording: vi.fn() } }));
vi.mock("@/hooks/useScreenRecorder", () => ({
	useScreenRecorder: () =>
		new Proxy(mocks.recorder as Record<string, unknown>, {
			get: (target, key: string) =>
				key in target
					? target[key]
					: /^(set|pause|resume|cancel|prep)/.test(key)
						? vi.fn()
						: false,
		}),
}));
vi.mock("@/hooks/useMicrophoneDevices", () => ({ useMicrophoneDevices: () => ({ devices: [] }) }));
vi.mock("@/hooks/useVideoDevices", () => ({ useVideoDevices: () => ({ devices: [] }) }));
vi.mock("./hooks/useWebcamPreviewOverlay", () => ({
	useWebcamPreviewOverlay: () => ({ webcamPreviewOffset: { x: 0, y: 0 } }),
}));
vi.mock("./hooks/useLaunchWindowSystemState", () => ({
	useLaunchWindowSystemState: () => ({ platform: "linux" }),
}));

const warnings = vi.spyOn(tauriApi, "getAudioWarnings");
const stopped: AudioWarning = { source: "microphone", problem: "stopped" };
MotionGlobalConfig.skipAnimations = true;
let root: Root;
let host: HTMLDivElement;
const notice = () => host.querySelector("[role=alert]");
const render = () =>
	act(async () =>
		root.render(
			<I18nProvider>
				<ThemeProvider>
					<HudWindow />
				</ThemeProvider>
			</I18nProvider>,
		),
	);
/** Answers the next check with these warnings. */
const check = (found: AudioWarning[] | null) => {
	warnings.mockResolvedValue(found);
	return act(() => vi.advanceTimersByTimeAsync(2000));
};

beforeEach(async () => {
	vi.useFakeTimers();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	Object.assign(window, {
		wayloAPI: new Proxy(
			{},
			{
				// Subscriptions return their cleanup; the rest never answers.
				get: (_, key: string) => () =>
					key.startsWith("on") ? () => undefined : new Promise(() => undefined),
			},
		),
	});
	mocks.recorder.recording = true;
	host = document.body.appendChild(document.createElement("div"));
	root = createRoot(host);
	await render();
});
afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("shows each audio problem above the bar, where it takes no clicks", async () => {
	await check([]);
	expect(notice()).toBeNull();
	await check([stopped, { source: "system audio", problem: "switched" }]);
	const lines = [...(notice()?.querySelectorAll("p") ?? [])].map((line) => line.textContent);
	expect(lines).toEqual([
		expect.stringContaining("The microphone stopped recording"),
		expect.stringContaining("System audio moved to another source"),
	]);
	expect(notice()?.className).toContain("audioNotices");
	expect(notice()?.querySelector("button")).toBeNull();
	// Not a toast: those float over the whole window.
	expect(notice()?.closest("[data-sonner-toast]")).toBeNull();
	act(() => host.querySelector<HTMLButtonElement>("[aria-label=Stop]")?.click());
	expect(mocks.recorder.toggleRecording).toHaveBeenCalledTimes(1);
});

it("says when a chosen microphone was swapped", async () => {
	await check([{ source: "microphone", problem: "switched" }]);
	expect(notice()?.textContent).toContain("another input is being recorded");
});

it("says the audio is back for a while, but not while the recording is busy", async () => {
	await check([stopped]);
	await check(null);
	expect(notice()?.textContent).toContain("stopped recording");
	await check([]);
	expect(notice()?.textContent).toContain("Audio is back");
	for (let polls = 0; polls < 4; polls += 1) await check([]);
	expect(notice()).toBeNull();
	await check([stopped]);
	await check([]);
	await check([stopped]);
	expect(notice()?.textContent).not.toContain("Audio is back");
});

it("clears the warning when the recording ends", async () => {
	await check([stopped]);
	mocks.recorder.recording = false;
	await render();
	expect(notice()).toBeNull();
});

it("keeps other messages away from the bar and its clicks", async () => {
	await act(async () => {
		toast.error("The recording could not be finished", { duration: 12_000 });
		await vi.advanceTimersByTimeAsync(100);
	});
	const message = document.querySelector("[data-sonner-toast]");
	expect(message?.textContent).toContain("could not be finished");
	expect(message?.className).toContain("pointer-events-none");
	expect(message?.closest("[data-sonner-toaster]")?.getAttribute("data-y-position")).toBe("top");
	act(() => void toast.dismiss());
});
