import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createTauriWayloBridge } from "./tauriWayloBridge";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("routes revealInFolder through the registered Tauri command", async () => {
	vi.mocked(invoke).mockResolvedValue({ success: true });
	const api = createTauriWayloBridge();
	const path = "/home/user/Videos/export with spaces.mp4";
	await expect(api.revealInFolder(path)).resolves.toEqual({ success: true });
	expect(invoke).toHaveBeenCalledWith("reveal_in_folder", { path });
});

it("propagates reveal failure to existing UI error handling", async () => {
	vi.mocked(invoke).mockRejectedValue(new Error("exported file does not exist"));
	await expect(createTauriWayloBridge().revealInFolder("/missing.mp4")).rejects.toThrow(
		"exported file does not exist",
	);
});

it("streams export chunks as raw Uint8Array payloads without JSON number-array conversion", async () => {
	vi.mocked(invoke)
		.mockResolvedValueOnce({
			success: true,
			streamId: "stream-42",
			tempPath: "/tmp/stream-42.mp4.part",
		})
		.mockResolvedValueOnce({ success: true })
		.mockResolvedValueOnce({
			success: true,
			tempPath: "/tmp/stream-42.mp4.part",
			bytesWritten: 4,
		})
		.mockResolvedValueOnce({
			success: true,
			path: "/home/user/Videos/ScreenRecorder/export.mp4",
		});

	const api = createTauriWayloBridge();
	const opened = await api.openExportStream({ extension: "mp4" });
	expect(opened).toEqual({
		success: true,
		streamId: "stream-42",
		tempPath: "/tmp/stream-42.mp4.part",
	});
	expect(invoke).toHaveBeenNthCalledWith(1, "open_export_stream", { extension: "mp4" });

	const chunk = new Uint8Array([10, 20, 30, 40]);
	await expect(api.writeExportStreamChunk("stream-42", 128, chunk)).resolves.toEqual({
		success: true,
	});
	expect(invoke).toHaveBeenNthCalledWith(2, "write_export_stream_chunk", chunk, {
		headers: {
			"x-waylo-stream-id": "stream-42",
			"x-waylo-position": "128",
		},
	});

	await expect(api.closeExportStream("stream-42")).resolves.toEqual({
		success: true,
		tempPath: "/tmp/stream-42.mp4.part",
		bytesWritten: 4,
	});
	expect(invoke).toHaveBeenNthCalledWith(3, "close_export_stream", {
		streamId: "stream-42",
		abort: undefined,
	});

	await expect(
		api.finalizeExportedVideo({
			tempPath: "/tmp/stream-42.mp4.part",
			fileName: "export.mp4",
			outputPath: null,
		}),
	).resolves.toEqual({
		success: true,
		path: "/home/user/Videos/ScreenRecorder/export.mp4",
	});
});

it("sends raw Uint8Array body for saveExportedVideo instead of JSON number array", async () => {
	vi.mocked(invoke).mockResolvedValue({
		success: true,
		path: "/home/user/Videos/ScreenRecorder/out.mp4",
	});
	const api = createTauriWayloBridge();
	const raw = new Uint8Array([1, 2, 3]);
	await api.saveExportedVideo(raw.buffer, "out.mp4");
	expect(invoke).toHaveBeenCalledWith("save_exported_video", expect.any(Uint8Array), {
		headers: {
			"x-waylo-file-name": "out.mp4",
		},
	});
});

it("sends the picked camera's label to the native recorder", async () => {
	vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
	vi.stubGlobal("navigator", {
		mediaDevices: {
			enumerateDevices: async () => [
				{ kind: "videoinput", deviceId: "abc", label: "HD Webcam (V4L2)" },
			],
		},
	});
	vi.mocked(invoke).mockRejectedValue(new Error("stop here"));
	const api = createTauriWayloBridge();
	await api.setRecordingPreferences({ webcamEnabled: true, webcamDeviceId: "abc" });
	await api.startNativeScreenRecording({ id: "screen:0", name: "Screen" } as never);
	expect(invoke).toHaveBeenCalledWith(
		expect.any(String),
		expect.objectContaining({
			config: expect.objectContaining({ webcamDevice: "HD Webcam (V4L2)" }),
		}),
	);
	vi.unstubAllGlobals();
});
