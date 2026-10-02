import type { DeviceLayout } from "./screenshotDevices";

/** Procedural MacBook Pro frame (react-mockframe macbook-pro, MIT). */
export const MACBOOK_MOCKFRAME_VIEWBOX = { width: 1148, height: 664 } as const;

/** Screen content area in viewBox coordinates (960×600 logical display). */
export const MACBOOK_MOCKFRAME_SCREEN = {
	x: 94,
	y: 24,
	width: 960,
	height: 600,
	radius: 10,
} as const;

const LID = { x: 70, y: 0, width: 1008, height: 624, topRadius: 20 } as const;
const INNER_BEZEL = { x: 74, y: 4, width: 1000, height: 616, topRadius: 16 } as const;
const NOTCH = { width: 180, height: 24, bottomRadius: 16 } as const;
const BASE = { y: 624, height: 40, overhang: 70 } as const;

const COLORS = {
	lid: "#333333",
	innerBezel: "#0d0d0d",
	camera: "#3c3d3d",
	cameraLens: "#1a1a2a",
	hingeTop: "#444444",
	hingeBottom: "#2a2a2a",
	trackpad: "#222222",
} as const;

function roundRectTop(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
) {
	const r = Math.min(radius, width / 2, height / 2);
	ctx.moveTo(x + r, y);
	ctx.lineTo(x + width - r, y);
	ctx.quadraticCurveTo(x + width, y, x + width, y + r);
	ctx.lineTo(x + width, y + height);
	ctx.lineTo(x, y + height);
	ctx.lineTo(x, y + r);
	ctx.quadraticCurveTo(x, y, x + r, y);
	ctx.closePath();
}

function scaleX(layout: DeviceLayout) {
	return layout.deviceWidth / MACBOOK_MOCKFRAME_VIEWBOX.width;
}

function scaleY(layout: DeviceLayout) {
	return layout.deviceHeight / MACBOOK_MOCKFRAME_VIEWBOX.height;
}

/** Draw MacBook chrome over the screenshot (device-local viewBox scaled to layout). */
export function paintMacbookChrome(ctx: CanvasRenderingContext2D, layout: DeviceLayout) {
	const sx = scaleX(layout);
	const sy = scaleY(layout);
	ctx.save();
	ctx.translate(layout.deviceX, layout.deviceY);
	ctx.scale(sx, sy);

	const screen = MACBOOK_MOCKFRAME_SCREEN;
	const notchX = screen.x + (screen.width - NOTCH.width) / 2;
	const notchY = screen.y;

	// Hinge / base
	const baseX = LID.x - BASE.overhang;
	const baseW = LID.width + BASE.overhang * 2;
	ctx.beginPath();
	ctx.moveTo(baseX + 90, BASE.y);
	ctx.lineTo(baseX + baseW - 90, BASE.y);
	ctx.quadraticCurveTo(baseX + baseW, BASE.y, baseX + baseW, BASE.y + 18);
	ctx.lineTo(baseX + baseW, BASE.y + BASE.height);
	ctx.lineTo(baseX, BASE.y + BASE.height);
	ctx.lineTo(baseX, BASE.y + 18);
	ctx.quadraticCurveTo(baseX, BASE.y, baseX + 90, BASE.y);
	ctx.closePath();
	ctx.fillStyle = COLORS.lid;
	ctx.fill();

	const hingeGrad = ctx.createLinearGradient(0, BASE.y, 0, BASE.y + 10);
	hingeGrad.addColorStop(0, COLORS.hingeTop);
	hingeGrad.addColorStop(1, COLORS.hingeBottom);
	ctx.fillStyle = hingeGrad;
	ctx.fillRect(baseX, BASE.y, baseW, 10);

	const trackW = baseW * 0.14;
	ctx.fillStyle = COLORS.trackpad;
	ctx.beginPath();
	ctx.roundRect(baseX + (baseW - trackW) / 2, BASE.y + 10, trackW, 6, [0, 0, 10, 10]);
	ctx.fill();

	// Lid shell with screen cutout (even-odd)
	ctx.beginPath();
	roundRectTop(ctx, LID.x, LID.y, LID.width, LID.height, LID.topRadius);
	ctx.moveTo(screen.x + screen.radius, screen.y);
	ctx.lineTo(screen.x + screen.width - screen.radius, screen.y);
	ctx.quadraticCurveTo(
		screen.x + screen.width,
		screen.y,
		screen.x + screen.width,
		screen.y + screen.radius,
	);
	ctx.lineTo(screen.x + screen.width, screen.y + screen.height);
	ctx.lineTo(screen.x, screen.y + screen.height);
	ctx.lineTo(screen.x, screen.y + screen.radius);
	ctx.quadraticCurveTo(screen.x, screen.y, screen.x + screen.radius, screen.y);
	ctx.closePath();
	ctx.fillStyle = COLORS.lid;
	ctx.fill("evenodd");

	// Inner bezel ring
	ctx.beginPath();
	roundRectTop(ctx, INNER_BEZEL.x, INNER_BEZEL.y, INNER_BEZEL.width, INNER_BEZEL.height, INNER_BEZEL.topRadius);
	ctx.moveTo(screen.x + screen.radius, screen.y);
	ctx.lineTo(screen.x + screen.width - screen.radius, screen.y);
	ctx.quadraticCurveTo(
		screen.x + screen.width,
		screen.y,
		screen.x + screen.width,
		screen.y + screen.radius,
	);
	ctx.lineTo(screen.x + screen.width, screen.y + screen.height);
	ctx.lineTo(screen.x, screen.y + screen.height);
	ctx.lineTo(screen.x, screen.y + screen.radius);
	ctx.quadraticCurveTo(screen.x, screen.y, screen.x + screen.radius, screen.y);
	ctx.closePath();
	ctx.fillStyle = COLORS.innerBezel;
	ctx.fill("evenodd");

	// Notch (covers top of screenshot)
	ctx.beginPath();
	ctx.moveTo(notchX, notchY);
	ctx.lineTo(notchX + NOTCH.width, notchY);
	ctx.lineTo(notchX + NOTCH.width, notchY + NOTCH.height - NOTCH.bottomRadius);
	ctx.quadraticCurveTo(
		notchX + NOTCH.width,
		notchY + NOTCH.height,
		notchX + NOTCH.width - NOTCH.bottomRadius,
		notchY + NOTCH.height,
	);
	ctx.lineTo(notchX + NOTCH.bottomRadius, notchY + NOTCH.height);
	ctx.quadraticCurveTo(notchX, notchY + NOTCH.height, notchX, notchY + NOTCH.height - NOTCH.bottomRadius);
	ctx.closePath();
	ctx.fillStyle = COLORS.innerBezel;
	ctx.fill();

	const camX = notchX + NOTCH.width / 2;
	const camY = notchY + 8;
	ctx.beginPath();
	ctx.arc(camX, camY, 4, 0, Math.PI * 2);
	ctx.fillStyle = COLORS.camera;
	ctx.fill();
	ctx.beginPath();
	ctx.arc(camX - 0.5, camY - 0.5, 2, 0, Math.PI * 2);
	ctx.fillStyle = COLORS.cameraLens;
	ctx.fill();

	ctx.restore();
}
