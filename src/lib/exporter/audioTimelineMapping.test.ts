import { describe, expect, it } from "vitest";
import {
	buildTimelineSlices,
	sourceTimeToOutputTime,
	timelineToSourceTime,
} from "./audioTimelineMapping";

// 10 s recording, first half at 2x: it shows as 0 to 2.5 s on the timeline.
const clips = [
	{ id: "a", startMs: 0, endMs: 2500, speed: 2 },
	{ id: "b", startMs: 5000, endMs: 10000, speed: 1 },
];
const slices = buildTimelineSlices(10000, [], [{ id: "s", startMs: 0, endMs: 5000, speed: 2 }]);
const toOutput = (timelineMs: number) =>
	sourceTimeToOutputTime(timelineToSourceTime(timelineMs, clips), slices);

describe("audio timeline mapping", () => {
	it("keeps position and length of a region inside a sped up clip", () => {
		expect(toOutput(1000)).toBe(1000);
		expect(toOutput(2000)).toBe(2000);
	});

	it("closes the timeline gap left after a sped up clip", () => {
		expect(toOutput(2500)).toBe(2500);
		expect(toOutput(4000)).toBe(2500);
		expect(toOutput(6000)).toBe(3500);
	});

	it("ends at the end of the last clip", () => {
		expect(timelineToSourceTime(12000, clips)).toBe(10000);
	});

	it("leaves times alone without clips", () => {
		expect(timelineToSourceTime(1234, [])).toBe(1234);
	});

	it("drops trimmed parts from the output", () => {
		const trimmed = buildTimelineSlices(10000, [{ startMs: 2000, endMs: 4000 }], []);
		expect(sourceTimeToOutputTime(3000, trimmed)).toBe(2000);
		expect(sourceTimeToOutputTime(6000, trimmed)).toBe(4000);
	});
});
