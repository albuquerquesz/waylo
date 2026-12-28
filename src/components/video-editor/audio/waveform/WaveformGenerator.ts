import { looksLikeWav, WavStreamReader } from "@/lib/audio/wavPcm";
import { WAVEFORM_DEFAULT_PEAK_COUNT } from "../../timeline/core/constants";
import type { AudioPeaksData } from "../../timeline/core/timelineTypes";
import { getAudioResourceCacheScope, getAudioResourceVersionKey } from "../audioResourceVersion";
import WorkerConstructor from "./waveform.worker?worker";
import { VersionedWaveformCache } from "./waveformCache";
import {
	normalizeWaveformPeaks,
	resolveWaveformPeakCount,
	StreamingPeakAccumulator,
} from "./waveformPeaks";
import {
	createTaskQueue,
	decideWaveformSource,
	isMp4WithoutAudio,
	WaveformSkippedError,
} from "./waveformPolicy";

const MAX_WAVEFORM_CACHE_ENTRIES = 24;

export class WaveformGenerator {
	private audioContext: AudioContext;
	private worker: Worker;
	private peaksCache = new VersionedWaveformCache<AudioPeaksData>(MAX_WAVEFORM_CACHE_ENTRIES);
	/** One source at a time: fetch plus decode holds the whole file in memory. */
	private readonly runExclusive = createTaskQueue(1);
	private pending = new Map<string, Promise<AudioPeaksData>>();
	/** Sources judged too large; remembered so they are not fetched again. */
	private skipped = new Set<string>();
	private workerRequestSeq = 0;
	private workerResolvers = new Map<
		number,
		{ resolve: (peaks: Float32Array) => void; reject: (err: Error) => void }
	>();

	constructor() {
		this.audioContext = new (
			window.AudioContext ||
			(window as typeof window & { webkitAudioContext?: typeof AudioContext })
				.webkitAudioContext
		)();
		this.worker = new WorkerConstructor();

		this.worker.addEventListener(
			"message",
			(event: MessageEvent<{ requestId: number; peaks?: Float32Array; error?: string }>) => {
				const { requestId, peaks, error } = event.data;
				const resolver = this.workerResolvers.get(requestId);
				if (!resolver) return;

				this.workerResolvers.delete(requestId);
				if (error) {
					resolver.reject(new Error(error));
				} else if (peaks) {
					resolver.resolve(peaks);
				}
			},
		);

		this.worker.addEventListener("error", (error: ErrorEvent) => {
			console.error("[WaveformGenerator] Worker fatal error:", error);
			const fatalError = error.error ?? new Error(error.message || "Worker crashed");

			// Reject all pending requests if the worker itself crashes
			for (const resolver of this.workerResolvers.values()) {
				resolver.reject(fatalError);
			}
			this.workerResolvers.clear();
		});
	}

	private computePeaksWithWorker(
		channels: Float32Array[],
		samples: number,
	): Promise<Float32Array> {
		return new Promise((resolve, reject) => {
			const requestId = ++this.workerRequestSeq;
			this.workerResolvers.set(requestId, { resolve, reject });

			this.worker.postMessage(
				{
					requestId,
					channels,
					samples,
				},
				channels.map((c) => c.buffer),
			);
		});
	}

	public async generate(
		url: string,
		peakCount = WAVEFORM_DEFAULT_PEAK_COUNT,
		resourceVersion = 0,
		durationSeconds: number | null = null,
	): Promise<AudioPeaksData> {
		const cacheScope = `${getAudioResourceCacheScope(url)}::${peakCount}`;
		const cacheKey = getAudioResourceVersionKey(cacheScope, resourceVersion);
		this.peaksCache.activate(cacheScope, cacheKey);
		const cached = this.peaksCache.get(cacheKey);
		if (cached) return cached;

		if (this.skipped.has(cacheKey)) throw new WaveformSkippedError("skip-size");

		const inflight = this.pending.get(cacheKey);
		if (inflight) return inflight;

		const request = this.runExclusive(async () => {
			const response = await fetch(url);
			if (!response.ok) {
				throw new Error(`Failed to load media: ${response.status}`);
			}
			const contentLength = Number(response.headers.get("content-length"));

			// Raw PCM sidecars (.mic.wav / .system.wav) are processed as a stream: the
			// file is never held in memory, so the size and duration limits below do
			// not apply to them.
			const streamed = await this.tryStreamWavPeaks(
				response,
				Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
				peakCount,
				url,
			);
			if (streamed) {
				this.peaksCache.setIfCurrent(cacheScope, cacheKey, streamed);
				this.pending.delete(cacheKey);
				return streamed;
			}
			if (await isMp4WithoutAudio(url)) {
				void response.body?.cancel().catch(() => undefined);
				throw new WaveformSkippedError("skip-no-audio");
			}
			if (response.bodyUsed) {
				// Not a WAV, and the sniff consumed the body: fetch again for the decode path.
				return this.generateByDecoding(
					await this.refetch(url),
					peakCount,
					durationSeconds,
					cacheScope,
					cacheKey,
				);
			}
			return this.generateByDecoding(
				response,
				peakCount,
				durationSeconds,
				cacheScope,
				cacheKey,
			);
		}).catch((error) => {
			if (error instanceof WaveformSkippedError) this.skipped.add(cacheKey);
			this.pending.delete(cacheKey);
			this.peaksCache.deactivateIfCurrent(cacheScope, cacheKey);
			throw error;
		});

		this.pending.set(cacheKey, request);
		return request;
	}

	private async refetch(url: string): Promise<Response> {
		const response = await fetch(url);
		if (!response.ok) throw new Error(`Failed to load media: ${response.status}`);
		return response;
	}

	/**
	 * Returns peaks when `response` is a supported WAV, `null` otherwise. In the
	 * `null` case the body has been cancelled (callers refetch).
	 */
	private async tryStreamWavPeaks(
		response: Response,
		contentLength: number | null,
		peakCount: number,
		url: string,
	): Promise<AudioPeaksData | null> {
		const body = response.body;
		if (!body) return null;
		const reader = body.getReader();
		const state: { accumulator: StreamingPeakAccumulator | null } = { accumulator: null };
		let totalFrames = 0;
		let sampleRate = 0;
		let wavReader: WavStreamReader | null = null;
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (!value || value.length === 0) continue;
				if (!wavReader) {
					if (!looksLikeWav(value)) {
						void reader.cancel().catch(() => undefined);
						return null;
					}
					wavReader = new WavStreamReader({
						totalFileBytes: contentLength,
						maxChannels: 2,
						onFormat: (format, frames) => {
							if (frames === null || frames <= 0) {
								throw new Error("WAV length unknown");
							}
							totalFrames = frames;
							sampleRate = format.sampleRate;
							state.accumulator = new StreamingPeakAccumulator(
								frames,
								resolveWaveformPeakCount(peakCount, frames / format.sampleRate),
							);
						},
						onFrames: (channels) => state.accumulator?.push(channels),
					});
				}
				wavReader.push(value);
			}
		} catch (error) {
			void reader.cancel().catch(() => undefined);
			if (!wavReader) return null;
			console.warn("[WaveformGenerator] WAV streaming failed", url, error);
			return null;
		}
		const finished = state.accumulator;
		if (!finished || totalFrames <= 0 || sampleRate <= 0) return null;
		const peaks = normalizeWaveformPeaks(finished.finish());
		return { peaks, durationMs: (totalFrames / sampleRate) * 1000 };
	}

	private async generateByDecoding(
		response: Response,
		peakCount: number,
		durationSeconds: number | null,
		cacheScope: string,
		cacheKey: string,
	): Promise<AudioPeaksData> {
		{
			const contentLength = Number(response.headers.get("content-length"));
			const decision = decideWaveformSource({
				byteLength:
					Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
				durationSeconds,
			});
			if (decision !== "generate") {
				void response.body?.cancel().catch(() => undefined);
				throw new WaveformSkippedError(decision);
			}

			const arrayBuffer = await response.arrayBuffer();
			const decoded = await this.audioContext.decodeAudioData(arrayBuffer);
			const boundedPeakCount = resolveWaveformPeakCount(peakCount, decoded.duration);
			const channels: Float32Array[] = [];
			for (let i = 0; i < decoded.numberOfChannels; i++) {
				// We slice to transfer the underlying buffer to the worker
				channels.push(decoded.getChannelData(i).slice());
			}

			const peaks = normalizeWaveformPeaks(
				await this.computePeaksWithWorker(channels, boundedPeakCount),
			);
			const result: AudioPeaksData = {
				peaks,
				durationMs: decoded.duration * 1000,
			};
			this.peaksCache.setIfCurrent(cacheScope, cacheKey, result);
			this.pending.delete(cacheKey);
			return result;
		}
	}
}

export const waveformGenerator = new WaveformGenerator();
