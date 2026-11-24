import { describe, expect, it } from "vitest";
import { AUDIO_SEEK_SETTLE_MS, audioSeekPolicy } from "./audioSeekPolicy";

const base = {
	timelineChanged: true,
	timelineJumped: true,
	isPlaying: false,
	msSinceLastTimelineChange: 1000,
	msSinceLastJump: 1000,
	deferralPending: false,
};

describe("audioSeekPolicy", () => {
	it("seeks right away for a single click after a quiet period", () => {
		expect(audioSeekPolicy(base)).toBe("seek");
	});

	it("defers rapid paused scrub steps", () => {
		expect(audioSeekPolicy({ ...base, msSinceLastTimelineChange: 16 })).toBe("defer");
		expect(
			audioSeekPolicy({ ...base, timelineJumped: false, msSinceLastTimelineChange: 16 }),
		).toBe("defer");
	});

	it("seeks once the settle window has passed", () => {
		expect(audioSeekPolicy({ ...base, msSinceLastTimelineChange: AUDIO_SEEK_SETTLE_MS })).toBe(
			"seek",
		);
		expect(audioSeekPolicy({ ...base, settled: true, msSinceLastTimelineChange: 0 })).toBe(
			"seek",
		);
	});

	it("does not defer regular playback ticks", () => {
		expect(
			audioSeekPolicy({
				...base,
				isPlaying: true,
				timelineJumped: false,
				msSinceLastTimelineChange: 33,
			}),
		).toBe("seek");
	});

	it("seeks a lone jump during playback, such as a trim skip", () => {
		expect(audioSeekPolicy({ ...base, isPlaying: true, msSinceLastTimelineChange: 33 })).toBe(
			"seek",
		);
	});

	it("defers repeated jumps during playback, such as a drag", () => {
		expect(
			audioSeekPolicy({
				...base,
				isPlaying: true,
				msSinceLastTimelineChange: 33,
				msSinceLastJump: 40,
			}),
		).toBe("defer");
	});

	it("keeps deferring other re-syncs while a seek is pending", () => {
		expect(audioSeekPolicy({ ...base, timelineChanged: false, deferralPending: true })).toBe(
			"defer",
		);
		expect(audioSeekPolicy({ ...base, timelineChanged: false, deferralPending: false })).toBe(
			"seek",
		);
	});
});
