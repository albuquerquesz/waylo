#!/usr/bin/env node
/**
 * Print frame size and largest interior transparent cutout for Apple bezel PNGs.
 * Usage: node scripts/measure-device-bezel.mjs path/to/frame.png
 */
import fs from "node:fs";
import { PNG } from "pngjs";

function measureCutout(png) {
	const { width: w, height: h, data } = png;
	const transparent = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) {
		transparent[i] = data[i * 4 + 3] === 0 ? 1 : 0;
	}

	const exterior = new Uint8Array(w * h);
	const queue = [];
	const pushExterior = (x, y) => {
		const idx = y * w + x;
		if (exterior[idx]) return;
		exterior[idx] = 1;
		queue.push(idx);
	};

	for (let x = 0; x < w; x++) {
		if (transparent[x]) pushExterior(x, 0);
		if (transparent[(h - 1) * w + x]) pushExterior(x, h - 1);
	}
	for (let y = 0; y < h; y++) {
		if (transparent[y * w]) pushExterior(0, y);
		if (transparent[y * w + w - 1]) pushExterior(w - 1, y);
	}

	while (queue.length > 0) {
		const idx = queue.pop();
		const x = idx % w;
		const y = (idx / w) | 0;
		for (const [dx, dy] of [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1],
		]) {
			const nx = x + dx;
			const ny = y + dy;
			if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
			const nidx = ny * w + nx;
			if (transparent[nidx] && !exterior[nidx]) pushExterior(nx, ny);
		}
	}

	let best = null;
	const seen = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const start = y * w + x;
			if (!transparent[start] || exterior[start] || seen[start]) continue;
			const component = [];
			const local = [start];
			seen[start] = 1;
			while (local.length > 0) {
				const idx = local.pop();
				component.push(idx);
				const cx = idx % w;
				const cy = (idx / w) | 0;
				for (const [dx, dy] of [
					[1, 0],
					[-1, 0],
					[0, 1],
					[0, -1],
				]) {
					const nx = cx + dx;
					const ny = cy + dy;
					if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
					const nidx = ny * w + nx;
					if (!transparent[nidx] || exterior[nidx] || seen[nidx]) continue;
					seen[nidx] = 1;
					local.push(nidx);
				}
			}
			if (!best || component.length > best.area) {
				let minX = w;
				let minY = h;
				let maxX = 0;
				let maxY = 0;
				for (const idx of component) {
					const px = idx % w;
					const py = (idx / w) | 0;
					minX = Math.min(minX, px);
					minY = Math.min(minY, py);
					maxX = Math.max(maxX, px);
					maxY = Math.max(maxY, py);
				}
				best = {
					area: component.length,
					screenX: minX,
					screenY: minY,
					screenWidth: maxX - minX + 1,
					screenHeight: maxY - minY + 1,
				};
			}
		}
	}

	return {
		frameWidth: w,
		frameHeight: h,
		...(best ?? {}),
	};
}

const path = process.argv[2];
if (!path) {
	console.error("Usage: node scripts/measure-device-bezel.mjs <frame.png>");
	process.exit(1);
}

const buffer = fs.readFileSync(path);
const png = PNG.sync.read(buffer);
console.log(JSON.stringify(measureCutout(png), null, 2));
