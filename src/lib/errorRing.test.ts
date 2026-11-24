import { describe, expect, it, vi } from "vitest";
import {
	createRateLimiter,
	describeError,
	ErrorRing,
	formatErrorDetails,
	installGlobalErrorHandlers,
} from "./errorRing";

describe("ErrorRing", () => {
	it("collapses repeats of the same error into a counter", () => {
		let time = 1000;
		const ring = new ErrorRing(100, () => time);
		const first = ring.push({
			source: "panel:timeline",
			message: "boom",
			stack: "at a (x.js:1)",
		});
		time = 2000;
		const second = ring.push({
			source: "panel:timeline",
			message: "boom",
			stack: "at a (x.js:1)",
		});
		expect(first.isNew).toBe(true);
		expect(second.isNew).toBe(false);
		expect(ring.list()).toHaveLength(1);
		expect(ring.list()[0]).toMatchObject({ count: 2, firstAt: 1000, lastAt: 2000 });
	});

	it("keeps different sources and stacks apart", () => {
		const ring = new ErrorRing();
		ring.push({ source: "a", message: "m" });
		ring.push({ source: "b", message: "m" });
		ring.push({ source: "a", message: "m", stack: "at other (y.js:2)" });
		expect(ring.list()).toHaveLength(3);
	});

	it("drops the oldest entry beyond the capacity of 100", () => {
		const ring = new ErrorRing();
		for (let index = 0; index < 120; index++) {
			ring.push({ source: "s", message: `error ${index}` });
		}
		expect(ring.list()).toHaveLength(100);
		expect(ring.list()[0].message).toBe("error 20");
		expect(ring.latest(2).map((entry) => entry.message)).toEqual(["error 118", "error 119"]);
	});

	it("notifies subscribers until they unsubscribe", () => {
		const ring = new ErrorRing();
		const listener = vi.fn();
		const unsubscribe = ring.subscribe(listener);
		ring.push({ source: "s", message: "one" });
		unsubscribe();
		ring.push({ source: "s", message: "two" });
		expect(listener).toHaveBeenCalledTimes(1);
	});
});

describe("createRateLimiter", () => {
	it("lets one notification through per 30 s", () => {
		let time = 0;
		const limiter = createRateLimiter(30_000, () => time);
		expect(limiter.tryAcquire()).toBe(true);
		time = 29_999;
		expect(limiter.tryAcquire()).toBe(false);
		time = 30_000;
		expect(limiter.tryAcquire()).toBe(true);
		time = 31_000;
		expect(limiter.tryAcquire()).toBe(false);
	});
});

describe("installGlobalErrorHandlers", () => {
	it("records error and unhandledrejection events and can be uninstalled", () => {
		const target = new EventTarget();
		const ring = new ErrorRing();
		const uninstall = installGlobalErrorHandlers(target, ring);
		target.dispatchEvent(
			Object.assign(new Event("error"), {
				message: "Script error",
				error: new Error("real"),
			}),
		);
		target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: "nope" }));
		expect(ring.list().map((entry) => [entry.source, entry.message])).toEqual([
			["window.error", "real"],
			["unhandledrejection", "nope"],
		]);
		uninstall();
		target.dispatchEvent(Object.assign(new Event("error"), { message: "later" }));
		expect(ring.list()).toHaveLength(2);
	});

	it("falls back to the event message when there is no error object", () => {
		const target = new EventTarget();
		const ring = new ErrorRing();
		installGlobalErrorHandlers(target, ring);
		target.dispatchEvent(Object.assign(new Event("error"), { message: "ResizeObserver loop" }));
		expect(ring.list()[0].message).toBe("ResizeObserver loop");
	});
});

describe("describeError and formatErrorDetails", () => {
	it("describes errors, strings and plain objects", () => {
		expect(describeError(new Error("x")).message).toBe("x");
		expect(describeError("y").message).toBe("y");
		expect(describeError({ a: 1 }).message).toBe('{"a":1}');
	});

	it("formats the latest entries with counts", () => {
		const ring = new ErrorRing(100, () => 0);
		ring.push({ source: "panel:preview", message: "bad" });
		ring.push({ source: "panel:preview", message: "bad" });
		expect(formatErrorDetails(ring.list())).toBe(
			"[1970-01-01T00:00:00.000Z] panel:preview x2: bad",
		);
		expect(formatErrorDetails([])).toBe("No errors recorded.");
	});
});
