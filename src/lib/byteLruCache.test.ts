import { describe, expect, it } from "vitest";
import { ByteLruCache } from "./byteLruCache";

describe("ByteLruCache", () => {
	it("evicts the least recently used entries once over budget", () => {
		const cache = new ByteLruCache(100); // 50 chars
		cache.set("a", "x".repeat(20));
		cache.set("b", "x".repeat(20));
		expect(cache.get("a")).toBeDefined(); // a becomes most recent
		cache.set("c", "x".repeat(20));
		expect(cache.get("b")).toBeUndefined();
		expect(cache.get("a")).toBeDefined();
		expect(cache.get("c")).toBeDefined();
		expect(cache.totalBytes).toBeLessThanOrEqual(100);
	});

	it("does not store entries larger than the budget", () => {
		const cache = new ByteLruCache(10);
		cache.set("big", "x".repeat(100));
		expect(cache.get("big")).toBeUndefined();
		expect(cache.size).toBe(0);
	});

	it("replaces an existing key without double counting", () => {
		const cache = new ByteLruCache(1000);
		cache.set("a", "x".repeat(10));
		cache.set("a", "y".repeat(5));
		expect(cache.totalBytes).toBe(10);
		expect(cache.get("a")).toBe("yyyyy");
	});
});
