import type { ScreenshotPoint } from "./screenshotCanvas";

/** Degrees. Composed like CSS `rotateZ(z) rotateY(y) rotateX(x)` with y pointing down. */
export type ScreenshotTilt = { x: number; y: number; z: number };
export type Quad = [ScreenshotPoint, ScreenshotPoint, ScreenshotPoint, ScreenshotPoint];
/** Row-major 3x3 matrix. */
export type Homography = [number, number, number, number, number, number, number, number, number];

export const TILT_LIMIT = 45;
export const FLAT_TILT: ScreenshotTilt = { x: 0, y: 0, z: 0 };

export const TILT_PRESETS = [
	{ id: "front", tilt: FLAT_TILT },
	{ id: "left", tilt: { x: 5, y: 25, z: 0 } },
	{ id: "right", tilt: { x: 5, y: -25, z: 0 } },
	{ id: "top", tilt: { x: 30, y: 0, z: 0 } },
	{ id: "bottom", tilt: { x: -30, y: 0, z: 0 } },
	{ id: "isometric", tilt: { x: 25, y: -30, z: 8 } },
] as const;

const CAMERA_DISTANCE_FACTOR = 2.2;

function clampAngle(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(-TILT_LIMIT, Math.min(TILT_LIMIT, Math.round(value)));
}

export function normalizeTilt(raw: unknown): ScreenshotTilt {
	if (!raw || typeof raw !== "object") return FLAT_TILT;
	const candidate = raw as Partial<ScreenshotTilt>;
	return { x: clampAngle(candidate.x), y: clampAngle(candidate.y), z: clampAngle(candidate.z) };
}

export function isFlatTilt(tilt: ScreenshotTilt | undefined): boolean {
	return !tilt || (tilt.x === 0 && tilt.y === 0 && tilt.z === 0);
}

export function sameTilt(left: ScreenshotTilt, right: ScreenshotTilt): boolean {
	return left.x === right.x && left.y === right.y && left.z === right.z;
}

export function tiltToCss(tilt: ScreenshotTilt): string {
	return `rotateZ(${tilt.z}deg) rotateY(${tilt.y}deg) rotateX(${tilt.x}deg)`;
}

/** Projected card corners (TL, TR, BR, BL), fitted and centered inside the `width x height` box. */
export function tiltQuad(width: number, height: number, tilt: ScreenshotTilt): Quad {
	const corners: Quad = [
		{ x: 0, y: 0 },
		{ x: width, y: 0 },
		{ x: width, y: height },
		{ x: 0, y: height },
	];
	if (isFlatTilt(tilt)) return corners;
	const [ax, ay, az] = [tilt.x, tilt.y, tilt.z].map((deg) => (deg * Math.PI) / 180);
	const distance = CAMERA_DISTANCE_FACTOR * Math.max(width, height);
	const projected = corners.map(({ x: px, y: py }) => {
		let x = px - width / 2;
		let y = py - height / 2;
		let z = 0;
		// rotateX
		[y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
		// rotateY
		[x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
		// rotateZ
		[x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
		const scale = distance / (distance - z);
		return { x: x * scale, y: y * scale };
	});
	const xs = projected.map((point) => point.x);
	const ys = projected.map((point) => point.y);
	const minX = Math.min(...xs);
	const minY = Math.min(...ys);
	const boxWidth = Math.max(...xs) - minX;
	const boxHeight = Math.max(...ys) - minY;
	const fit = Math.min(1, width / boxWidth, height / boxHeight);
	const offsetX = (width - boxWidth * fit) / 2;
	const offsetY = (height - boxHeight * fit) / 2;
	return projected.map((point) => ({
		x: (point.x - minX) * fit + offsetX,
		y: (point.y - minY) * fit + offsetY,
	})) as Quad;
}

/** Maps the rect `(0,0)-(width,height)` onto `quad` (TL, TR, BR, BL). */
export function homographyFromRect(width: number, height: number, quad: Quad): Homography {
	const [p0, p1, p2, p3] = quad;
	const dx1 = p1.x - p2.x;
	const dx2 = p3.x - p2.x;
	const dx3 = p0.x - p1.x + p2.x - p3.x;
	const dy1 = p1.y - p2.y;
	const dy2 = p3.y - p2.y;
	const dy3 = p0.y - p1.y + p2.y - p3.y;
	let g = 0;
	let h = 0;
	if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
		const den = dx1 * dy2 - dx2 * dy1;
		g = (dx3 * dy2 - dx2 * dy3) / den;
		h = (dx1 * dy3 - dx3 * dy1) / den;
	}
	const a = p1.x - p0.x + g * p1.x;
	const b = p3.x - p0.x + h * p3.x;
	const d = p1.y - p0.y + g * p1.y;
	const e = p3.y - p0.y + h * p3.y;
	return [a / width, b / height, p0.x, d / width, e / height, p0.y, g / width, h / height, 1];
}

export function invertHomography(m: Homography): Homography {
	const [a, b, c, d, e, f, g, h, i] = m;
	const A = e * i - f * h;
	const B = -(d * i - f * g);
	const C = d * h - e * g;
	const det = a * A + b * B + c * C;
	return [
		A / det,
		-(b * i - c * h) / det,
		(b * f - c * e) / det,
		B / det,
		(a * i - c * g) / det,
		-(a * f - c * d) / det,
		C / det,
		-(a * h - b * g) / det,
		(a * e - b * d) / det,
	];
}

export function applyHomography(m: Homography, point: ScreenshotPoint): ScreenshotPoint {
	const w = m[6] * point.x + m[7] * point.y + m[8];
	return {
		x: (m[0] * point.x + m[1] * point.y + m[2]) / w,
		y: (m[3] * point.x + m[4] * point.y + m[5]) / w,
	};
}
