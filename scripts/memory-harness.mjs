#!/usr/bin/env node
/**
 * Node memory harness for the long recording memory work (docs/memoria-editor.md).
 *
 * It reproduces the allocation pattern of the main offenders with synthetic data
 * (nothing is read from disk) and prints peak RSS per scenario, each in its own
 * process so numbers do not contaminate each other.
 *
 *   node scripts/memory-harness.mjs                  # default sizes
 *   node scripts/memory-harness.mjs --old 1,3,5 --new 1,5,10
 *
 * Keep the OLD sizes small: they allocate the whole recording, like the old code
 * did (about 58 MB per minute for the waveform, 23 MB per minute per source for
 * export audio). Larger durations are extrapolated linearly in the table.
 * Not run by `npm test`.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1].split(",").map(Number) : fallback;
};
const oldMinutes = opt("--old", [1, 3, 5]);
const newMinutes = opt("--new", [1, 5, 10]);

function run(scenario, minutes) {
	const result = spawnSync(
		process.execPath,
		[
			"--max-old-space-size=700",
			"--expose-gc",
			path.join(root, "node_modules/vite-node/vite-node.mjs"),
			"--config",
			path.join(root, "vitest.config.ts"),
			path.join(root, "scripts/memory-scenarios.ts"),
			scenario,
			String(minutes),
		],
		{ cwd: root, encoding: "utf8" },
	);
	if (result.status !== 0) {
		console.error(result.stderr || result.stdout);
		throw new Error(`${scenario} ${minutes} failed`);
	}
	const line = result.stdout
		.trim()
		.split("\n")
		.filter((l) => l.startsWith("{"))
		.pop();
	return JSON.parse(line);
}

const rows = [];
for (const [scenario, list] of [
	["waveform-old", oldMinutes],
	["waveform-new", newMinutes],
	["export-audio-old", oldMinutes],
	["export-audio-new", newMinutes],
]) {
	for (const minutes of list) rows.push(run(scenario, minutes));
}
rows.push(run("history-structured", 0), run("history-plain", 0), run("frame-queue", 0));

console.log("\nscenario            minutes  peak RSS delta (MB)  digest");
for (const r of rows) {
	if (r.scenario === "frame-queue") continue;
	const digest = r.peaksDigest ?? r.mixDigest ?? "";
	console.log(
		`${r.scenario.padEnd(19)} ${String(r.minutes).padStart(7)}  ${String(r.peakDeltaMb).padStart(19)}  ${digest}`,
	);
}

const delta = (s, m) => rows.find((r) => r.scenario === s && r.minutes === m)?.peakDeltaMb;
console.log(
	"\nlinear extrapolation (MB per minute of the OLD paths, from the largest measured size):",
);
for (const s of ["waveform-old", "export-audio-old"]) {
	const lo = Math.min(...oldMinutes);
	const m = Math.max(...oldMinutes);
	// Slope between the smallest and largest run removes the fixed process overhead.
	const perMin = m > lo ? (delta(s, m) - delta(s, lo)) / (m - lo) : delta(s, m) / m;
	console.log(
		`${s}: ${perMin.toFixed(1)} MB/min -> 10 min ${((perMin * 10) / 1024).toFixed(2)} GB, 30 min ${((perMin * 30) / 1024).toFixed(2)} GB, 60 min ${((perMin * 60) / 1024).toFixed(2)} GB`,
	);
}
for (const s of ["waveform-new", "export-audio-new"]) {
	const m = Math.max(...newMinutes);
	console.log(`${s}: ${delta(s, m)} MB at ${m} min (flat, O(chunk))`);
}
console.log("\n" + JSON.stringify(rows, null, 1));
