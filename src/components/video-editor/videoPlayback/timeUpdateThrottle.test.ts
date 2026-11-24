import { describe, expect, it } from "vitest";
import { createTimeUpdateGate } from "./timeUpdateThrottle";

describe("createTimeUpdateGate", () => {
	it("publishes the first tick", () => {
		const gate = createTimeUpdateGate(() => 0, 30);
		expect(gate.shouldPublishPlaybackTick()).toBe(true);
	});

	it("halves the rate of 60 fps ticks but keeps every 30 fps tick", () => {
		let clock = 0;
		const gate = createTimeUpdateGate(() => clock, 30);

		let published60 = 0;
		for (let tick = 0; tick < 60; tick++) {
			clock = tick * (1000 / 60);
			if (gate.shouldPublishPlaybackTick()) published60++;
		}
		expect(published60).toBe(30);

		const gate30 = createTimeUpdateGate(() => clock, 30);
		let published30 = 0;
		for (let tick = 0; tick < 30; tick++) {
			clock = tick * (1000 / 30);
			if (gate30.shouldPublishPlaybackTick()) published30++;
		}
		expect(published30).toBe(30);
	});

	it("restarts the interval after a forced publish", () => {
		let clock = 100;
		const gate = createTimeUpdateGate(() => clock, 30);
		gate.markPublished();
		clock = 110;
		expect(gate.shouldPublishPlaybackTick()).toBe(false);
		clock = 131;
		expect(gate.shouldPublishPlaybackTick()).toBe(true);
	});
});
