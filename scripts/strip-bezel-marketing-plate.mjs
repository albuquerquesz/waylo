#!/usr/bin/env node
/**
 * Remove Apple's opaque black marketing plate from Product Bezel PNGs.
 * Keeps device hardware; exterior black connected to transparent corners is cleared.
 *
 * Usage: node scripts/strip-bezel-marketing-plate.mjs path/in.png path/out.png
 */
import fs from "node:fs";
import { PNG } from "pngjs";

function isPlateBlack(r, g, b, a) {
	return a > 180 && r < 35 && g < 35 && b < 35;
}

function stripPlate(png) {
	const { width: w, height: h, data } = png;
	const exterior = new Uint8Array(w * h);
	const queue = [];

	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const idx = (y * w + x) * 4;
			if (data[idx + 3] === 0) {
				exterior[y * w + x] = 1;
				queue.push(y * w + x);
			}
		}
	}

	while (queue.length > 0) {
		const cell = queue.pop();
		const x = cell % w;
		const y = (cell / w) | 0;
		for (const [dx, dy] of [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1],
		]) {
			const nx = x + dx;
			const ny = y + dy;
			if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
			const ncell = ny * w + nx;
			if (exterior[ncell]) continue;
			const idx = ncell * 4;
			if (isPlateBlack(data[idx], data[idx + 1], data[idx + 2], data[idx + 3])) {
				exterior[ncell] = 1;
				queue.push(ncell);
			}
		}
	}

	let removed = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const cell = y * w + x;
			if (!exterior[cell]) continue;
			const idx = cell * 4;
			if (data[idx + 3] === 0) continue;
			data[idx] = 0;
			data[idx + 1] = 0;
			data[idx + 2] = 0;
			data[idx + 3] = 0;
			removed++;
		}
	}
	return removed;
}

const input = process.argv[2];
const output = process.argv[3];
if (!input || !output) {
	console.error("Usage: node scripts/strip-bezel-marketing-plate.mjs <in.png> <out.png>");
	process.exit(1);
}

const png = PNG.sync.read(fs.readFileSync(input));
const removed = stripPlate(png);
fs.writeFileSync(output, PNG.sync.write(png));
console.log(`Wrote ${output} (cleared ${removed} plate pixels)`);
