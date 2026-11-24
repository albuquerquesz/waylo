import { describe, expect, it, vi } from "vitest";
import type { TimeoutScheduler } from "@/lib/withTimeout";
import { attachSeekWatchdog, type SeekableMedia } from "./seekWatchdog";

class FakeMedia extends EventTarget implements SeekableMedia {
	private time = 0;
	assigned: number[] = [];
	get currentTime() {
		return this.time;
	}
	/** Assigning starts a seek: the browser fires `seeking` right away. */
	set currentTime(value: number) {
		this.time = value;
		this.assigned.push(value);
		this.dispatchEvent(new Event("seeking"));
	}
	finishSeek() {
		this.dispatchEvent(new Event("seeked"));
	}
}

function fakeClock() {
	let now = 0;
	const timers = new Map<number, { at: number; handler: () => void }>();
	let next = 1;
	const scheduler: TimeoutScheduler = {
		setTimeout: (handler, ms) => {
			timers.set(next, { at: now + ms, handler });
			return next++;
		},
		clearTimeout: (handle) => void timers.delete(handle as number),
	};
	return {
		scheduler,
		advance(ms: number) {
			const end = now + ms;
			for (;;) {
				const due = [...timers.entries()]
					.filter(([, timer]) => timer.at <= end)
					.sort((a, b) => a[1].at - b[1].at)[0];
				if (!due) break;
				timers.delete(due[0]);
				now = due[1].at;
				due[1].handler();
			}
			now = end;
		},
		pending: () => timers.size,
	};
}

function setup() {
	const media = new FakeMedia();
	const clock = fakeClock();
	const onRecover = vi.fn();
	const onSettled = vi.fn();
	const detach = attachSeekWatchdog({
		media,
		onRecover,
		onSettled,
		frameDurationSeconds: 0.1,
		scheduler: clock.scheduler,
	});
	return { media, clock, onRecover, onSettled, detach };
}

describe("attachSeekWatchdog", () => {
	it("stays quiet when seeked arrives in time", () => {
		const { media, clock, onRecover } = setup();
		media.currentTime = 5;
		clock.advance(800);
		media.finishSeek();
		clock.advance(10_000);
		expect(media.assigned).toEqual([5]);
		expect(onRecover).not.toHaveBeenCalled();
		expect(clock.pending()).toBe(0);
	});

	it("nudges one frame at 1.5 s, then seeks back to the target", () => {
		const { media, clock, onRecover } = setup();
		media.currentTime = 5;
		clock.advance(1_500);
		expect(media.assigned).toEqual([5, 4.9]);
		media.finishSeek(); // nudge done
		expect(media.assigned).toEqual([5, 4.9, 5]);
		media.finishSeek(); // restore done
		clock.advance(10_000);
		expect(onRecover).not.toHaveBeenCalled();
	});

	it("nudges forward at the start of the media", () => {
		const { media, clock } = setup();
		media.currentTime = 0.05;
		clock.advance(1_500);
		expect(media.assigned[1]).toBeCloseTo(0.15);
	});

	it("calls recover once at 3 s and not again", () => {
		const { media, clock, onRecover } = setup();
		media.currentTime = 5;
		clock.advance(2_999);
		expect(onRecover).not.toHaveBeenCalled();
		clock.advance(1);
		expect(onRecover).toHaveBeenCalledTimes(1);
		clock.advance(30_000);
		expect(onRecover).toHaveBeenCalledTimes(1);
	});

	it("reports settled when a seek finishes after recovery", () => {
		const { media, clock, onSettled } = setup();
		media.currentTime = 5;
		clock.advance(3_000);
		media.finishSeek();
		expect(onSettled).toHaveBeenCalledTimes(1);
		media.finishSeek();
		expect(onSettled).toHaveBeenCalledTimes(1);
	});

	it("a new seek restarts the timers", () => {
		const { media, clock, onRecover } = setup();
		media.currentTime = 5;
		clock.advance(2_000);
		media.currentTime = 9;
		clock.advance(1_400);
		expect(onRecover).not.toHaveBeenCalled();
		expect(media.assigned).toEqual([5, 4.9, 9]);
		clock.advance(1_600);
		expect(onRecover).toHaveBeenCalledTimes(1);
	});

	it("detach removes listeners and timers", () => {
		const { media, clock, onRecover, detach } = setup();
		media.currentTime = 5;
		detach();
		clock.advance(10_000);
		media.currentTime = 6;
		clock.advance(10_000);
		expect(onRecover).not.toHaveBeenCalled();
		expect(clock.pending()).toBe(0);
	});
});
