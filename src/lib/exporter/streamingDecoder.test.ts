import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	getDecodedFrameStartupOffsetUs,
	getDecodedFrameTimelineOffsetUs,
	StreamingVideoDecoder,
} from "./streamingDecoder";

const {
	mockDemuxerLoad,
	mockDemuxerGetMediaInfo,
	mockDemuxerDestroy,
	mockDemuxerGetDecoderConfig,
} = vi.hoisted(() => ({
	mockDemuxerLoad: vi.fn(),
	mockDemuxerGetMediaInfo: vi.fn(async () => ({
		duration: 4,
		start_time: 0,
		streams: [
			{
				codec_type_string: "video",
				width: 1920,
				height: 1080,
				avg_frame_rate: "30/1",
				codec_string: "avc1.640034",
				start_time: 0,
				duration: 4,
			},
		],
	})),
	mockDemuxerDestroy: vi.fn(),
	mockDemuxerGetDecoderConfig: vi.fn(),
}));

vi.mock("web-demuxer", () => ({
	WebDemuxer: class MockWebDemuxer {
		load = mockDemuxerLoad;
		getMediaInfo = mockDemuxerGetMediaInfo;
		destroy = mockDemuxerDestroy;
		getDecoderConfig = mockDemuxerGetDecoderConfig;
	},
}));

const mockReadLocalFile = vi.fn();
const mockGetLocalMediaUrl = vi.fn(async (filePath: string) => ({
	success: true,
	url: `http://127.0.0.1:4321/video?path=${encodeURIComponent(filePath)}`,
}));

describe("StreamingVideoDecoder local media loading", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		mockDemuxerLoad.mockReset();
		mockDemuxerGetMediaInfo.mockClear();
		mockDemuxerDestroy.mockClear();
		mockDemuxerGetDecoderConfig.mockClear();
		mockReadLocalFile.mockReset();
		mockGetLocalMediaUrl.mockReset();
		mockGetLocalMediaUrl.mockImplementation(async (filePath: string) => ({
			success: true,
			url: `http://127.0.0.1:4321/video?path=${encodeURIComponent(filePath)}`,
		}));
		Object.assign(globalThis, {
			window: {
				location: {
					href: "http://localhost:5173/",
				},
				wayloAPI: {
					readLocalFile: mockReadLocalFile,
					getLocalMediaUrl: mockGetLocalMediaUrl,
				},
			},
		});
	});

	it("loads loopback media-server URLs directly into WebDemuxer", async () => {
		const decoder = new StreamingVideoDecoder();
		await decoder.loadMetadata("http://127.0.0.1:43123/video?path=%2Ftmp%2Fcapture.mp4");

		expect(window.wayloAPI.readLocalFile).not.toHaveBeenCalled();
		expect(mockDemuxerLoad).toHaveBeenCalledWith(
			"http://127.0.0.1:43123/video?path=%2Ftmp%2Fcapture.mp4",
		);
	});

	it("resolves absolute local paths to range-streamed media URLs", async () => {
		const decoder = new StreamingVideoDecoder();
		await decoder.loadMetadata("/tmp/capture.mp4");

		expect(window.wayloAPI.getLocalMediaUrl).toHaveBeenCalledWith("/tmp/capture.mp4");
		expect(mockDemuxerLoad).toHaveBeenCalledWith(
			"http://127.0.0.1:4321/video?path=%2Ftmp%2Fcapture.mp4",
		);
	});

	it("retries the range-streamed URL when direct local loading fails", async () => {
		mockDemuxerLoad.mockReset();
		mockDemuxerLoad
			.mockRejectedValueOnce(new Error("get_media_info failed: Failed after 3 attempts"))
			.mockResolvedValueOnce(undefined);
		const decoder = new StreamingVideoDecoder();
		await decoder.loadMetadata("/tmp/fallback.mp4");

		expect(mockDemuxerLoad).toHaveBeenNthCalledWith(
			2,
			"http://127.0.0.1:4321/video?path=%2Ftmp%2Ffallback.mp4",
		);
		expect(window.wayloAPI.readLocalFile).not.toHaveBeenCalled();
	});

	it("keeps an explicit local retry on the range-streamed URL", async () => {
		const decoder = new StreamingVideoDecoder();
		await decoder.loadMetadata("/tmp/retry.mp4", {
			useFallbackMediaSource: true,
		});

		expect(mockDemuxerLoad).toHaveBeenCalledWith(
			"http://127.0.0.1:4321/video?path=%2Ftmp%2Fretry.mp4",
		);
		expect(window.wayloAPI.readLocalFile).not.toHaveBeenCalled();
	});
});

describe("getDecodedFrameStartupOffsetUs", () => {
	it("ignores positive stream start metadata when the first decoded frame matches it", () => {
		expect(
			getDecodedFrameStartupOffsetUs(4_978_000, {
				streamStartTime: 4.978,
			}),
		).toBe(0);
	});

	it("returns only the startup gap beyond the stream start timestamp", () => {
		expect(
			getDecodedFrameStartupOffsetUs(5_128_000, {
				streamStartTime: 4.978,
			}),
		).toBe(150_000);
	});

	it("falls back to media start time and then zero when stream metadata is missing", () => {
		expect(
			getDecodedFrameStartupOffsetUs(250_000, {
				mediaStartTime: 0.1,
			}),
		).toBe(150_000);

		expect(getDecodedFrameStartupOffsetUs(250_000, {})).toBe(250_000);
	});
});

describe("getDecodedFrameTimelineOffsetUs", () => {
	it("preserves a non-zero stream start time when decoded timestamps match the stream start", () => {
		expect(
			getDecodedFrameTimelineOffsetUs(6_741_667, {
				mediaStartTime: 0,
				streamStartTime: 6.741667,
			}),
		).toBe(6_741_667);
	});

	it("includes both the stream start offset and any startup gap beyond it", () => {
		expect(
			getDecodedFrameTimelineOffsetUs(5_128_000, {
				mediaStartTime: 0,
				streamStartTime: 4.978,
			}),
		).toBe(5_128_000);
	});

	it("falls back to a media-relative startup gap when stream metadata is missing", () => {
		expect(
			getDecodedFrameTimelineOffsetUs(250_000, {
				mediaStartTime: 0.1,
			}),
		).toBe(150_000);
	});
});

describe("frames of recordings with long gaps", () => {
	/** Source time and frame time, in ms, of everything delivered to the renderer. */
	async function deliver(frameTimesMs: number[], trims: Array<[number, number]>) {
		let output: (frame: VideoFrame) => void = () => undefined;
		vi.stubGlobal(
			"VideoDecoder",
			class {
				state = "configured";
				decodeQueueSize = 0;
				constructor(init: VideoDecoderInit) {
					output = init.output;
				}
				configure() {}
				decode(chunk: { timestamp: number }) {
					output({ timestamp: chunk.timestamp, close: () => undefined } as VideoFrame);
				}
				async flush() {}
				close() {}
			},
		);
		const chunks = frameTimesMs.map((timeMs) => ({ timestamp: timeMs * 1000 }));
		const decoder = new StreamingVideoDecoder();
		Object.assign(decoder, {
			metadata: { width: 64, height: 64, duration: 4, frameRate: 30, codec: "avc1" },
			demuxer: {
				getDecoderConfig: async () => ({ codec: "avc1.640034" }),
				read: () => ({
					getReader: () => ({
						read: async () => ({ done: chunks.length === 0, value: chunks.shift() }),
						cancel: () => undefined,
					}),
				}),
			},
		});
		const delivered: Array<{ sourceMs: number; frameMs: number }> = [];
		await decoder.decodeAll(
			30,
			trims.map(([startMs, endMs], index) => ({ id: `trim-${index}`, startMs, endMs })),
			undefined,
			async (frame, _exportUs, sourceMs) => {
				delivered.push({ sourceMs, frameMs: frame.timestamp / 1000 });
			},
		);
		return delivered;
	}
	const steady = (fromMs: number, toMs: number) => {
		const times: number[] = [];
		for (let index = Math.ceil((fromMs * 30) / 1000); (index * 1000) / 30 < toMs; index++) {
			times.push((index * 1000) / 30);
		}
		return times;
	};
	// Nothing changes on screen from 0.5s to 2s.
	const gap = [...steady(0, 500), ...steady(2000, 4000)];

	it.each<[string, Array<[number, number]>, number]>([
		["the whole recording", [], 120],
		["a cut in the gap", [[0, 1000]], 90],
		[
			"a clip that ends and another that starts in the gap",
			[
				[700, 1200],
				[3000, 4000],
			],
			75,
		],
	])("never appear ahead of time with %s", async (_name, trims, count) => {
		const delivered = await deliver(gap, trims);
		expect(delivered).toHaveLength(count);
		expect(Math.max(...delivered.map((item) => item.frameMs - item.sourceMs))).toBeLessThan(20);
		expect(delivered.filter(({ sourceMs }) => sourceMs >= 2000)[0].frameMs).toBeCloseTo(2000);
	});

	it("leave steady recordings as they were", async () => {
		for (const { sourceMs, frameMs } of await deliver(steady(0, 4000), [[1010, 1505]])) {
			expect(Math.abs(sourceMs - frameMs)).toBeLessThanOrEqual(17);
		}
	});
});
