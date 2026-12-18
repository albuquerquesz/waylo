/**
 * Selection geometry for new blur regions. Everything here works in SOURCE pixel coordinates
 * (the screenshot's own pixels), so hit testing and dragging stay exact whatever the zoom, tilt
 * or device frame. Only drawing converts to canvas pixels, and only on the throwaway draft layer.
 */

import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import {
	BLUR_MIN_REGION_SIZE,
	type BlurRegion,
	type BlurShape,
	isTiledBlur,
	normalizeBlurRegion,
} from "./screenshotBlur";
import { type DeviceLayout, imagePointToCanvasPoint } from "./screenshotDevices";
import { applyHomography, type Homography } from "./screenshotPerspective";

type Point = { x: number; y: number };

export type BlurHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Corners first so they win over edge handles where hit areas overlap. */
export const BLUR_HANDLES: readonly BlurHandle[] = ["nw", "ne", "se", "sw", "n", "e", "s", "w"];

/** Pointer tolerance for hits, in screen pixels. Converted to source pixels by the caller. */
export const BLUR_HIT_TOLERANCE_PX = 4;
export const BLUR_HANDLE_HIT_PX = 8;
export const BLUR_HANDLE_DRAW_PX = 9;

export function blurRegionOf(annotation: ScreenshotAnnotation): BlurRegion {
	return {
		x: Math.min(annotation.x, annotation.x + annotation.width),
		y: Math.min(annotation.y, annotation.y + annotation.height),
		width: Math.abs(annotation.width),
		height: Math.abs(annotation.height),
	};
}

export function findTiledBlur(
	annotations: ScreenshotAnnotation[],
	id: string | null,
): ScreenshotAnnotation | null {
	if (!id) return null;
	const found = annotations.find((annotation) => annotation.id === id);
	return found && isTiledBlur(found) ? found : null;
}

/** Whether `point` is inside the region (or its ellipse) grown by `tolerance` source pixels. */
export function pointInBlurRegion(
	region: BlurRegion,
	shape: BlurShape | undefined,
	point: Point,
	tolerance: number,
): boolean {
	if (shape === "ellipse") {
		const radiusX = region.width / 2 + tolerance;
		const radiusY = region.height / 2 + tolerance;
		const dx = (point.x - (region.x + region.width / 2)) / radiusX;
		const dy = (point.y - (region.y + region.height / 2)) / radiusY;
		return dx * dx + dy * dy <= 1;
	}
	return (
		point.x >= region.x - tolerance &&
		point.x <= region.x + region.width + tolerance &&
		point.y >= region.y - tolerance &&
		point.y <= region.y + region.height + tolerance
	);
}

/**
 * Topmost new-style blur region under `point`, or null. Legacy blur annotations (no `mode`) and
 * every other annotation type are ignored, so they can never be selected or modified.
 */
export function hitTestBlurRegions(
	annotations: ScreenshotAnnotation[],
	point: Point,
	tolerance: number,
): string | null {
	for (let index = annotations.length - 1; index >= 0; index--) {
		const annotation = annotations[index];
		if (!isTiledBlur(annotation)) continue;
		if (pointInBlurRegion(blurRegionOf(annotation), annotation.shape, point, tolerance)) {
			return annotation.id;
		}
	}
	return null;
}

export function blurHandlePoint(region: BlurRegion, handle: BlurHandle): Point {
	const left = region.x;
	const right = region.x + region.width;
	const top = region.y;
	const bottom = region.y + region.height;
	const centerX = region.x + region.width / 2;
	const centerY = region.y + region.height / 2;
	switch (handle) {
		case "nw":
			return { x: left, y: top };
		case "n":
			return { x: centerX, y: top };
		case "ne":
			return { x: right, y: top };
		case "e":
			return { x: right, y: centerY };
		case "se":
			return { x: right, y: bottom };
		case "s":
			return { x: centerX, y: bottom };
		case "sw":
			return { x: left, y: bottom };
		case "w":
			return { x: left, y: centerY };
	}
}

/**
 * Handle under `point`, or null. `tolerance` is the handle hit radius in source pixels. Edge
 * handles are skipped on regions too small to tell them apart from the corners.
 */
export function hitTestBlurHandle(
	region: BlurRegion,
	point: Point,
	tolerance: number,
): BlurHandle | null {
	for (const handle of BLUR_HANDLES) {
		if ((handle === "n" || handle === "s") && region.width < tolerance * 4) continue;
		if ((handle === "e" || handle === "w") && region.height < tolerance * 4) continue;
		const target = blurHandlePoint(region, handle);
		if (
			Math.abs(point.x - target.x) <= tolerance &&
			Math.abs(point.y - target.y) <= tolerance
		) {
			return handle;
		}
	}
	return null;
}

export function cursorForBlurHandle(handle: BlurHandle): string {
	switch (handle) {
		case "n":
		case "s":
			return "ns-resize";
		case "e":
		case "w":
			return "ew-resize";
		case "nw":
		case "se":
			return "nwse-resize";
		case "ne":
		case "sw":
			return "nesw-resize";
	}
}

/**
 * Moves a region by a delta in source pixels. The size is kept and the region is held inside the
 * image, so dragging past an edge slides along it instead of shrinking the region.
 */
export function moveBlurRegion(
	region: BlurRegion,
	deltaX: number,
	deltaY: number,
	imageWidth: number,
	imageHeight: number,
): BlurRegion {
	const maxX = Math.max(0, imageWidth - region.width);
	const maxY = Math.max(0, imageHeight - region.height);
	const x = Math.min(maxX, Math.max(0, Math.round(region.x + deltaX)));
	const y = Math.min(maxY, Math.max(0, Math.round(region.y + deltaY)));
	return (
		normalizeBlurRegion(
			{ x, y, width: region.width, height: region.height },
			imageWidth,
			imageHeight,
		) ?? region
	);
}

/**
 * Places the dragged edge of one axis: inside the image, at least BLUR_MIN_REGION_SIZE away from
 * the fixed edge, and on whichever side of it the pointer is (dragging across flips the region).
 * Returns null when the axis is too short to hold a region.
 */
function placeEdge(anchor: number, moving: number, limit: number): number | null {
	const min = BLUR_MIN_REGION_SIZE;
	let edge = Math.min(limit, Math.max(0, Math.round(moving)));
	if (Math.abs(edge - anchor) < min) edge = anchor + (edge >= anchor ? min : -min);
	if (edge > limit) edge = anchor - min;
	if (edge < 0) edge = anchor + min;
	return edge >= 0 && edge <= limit && Math.abs(edge - anchor) >= min ? edge : null;
}

/**
 * Resizes a region by dragging `handle` by (deltaX, deltaY) source pixels from where the drag
 * started. The opposite edges stay fixed, dragging past them flips the region, the result stays
 * inside the image and never gets smaller than BLUR_MIN_REGION_SIZE. With `keepAspect` the
 * region keeps the aspect ratio it had when the drag started.
 */
export function resizeBlurRegion(
	region: BlurRegion,
	handle: BlurHandle,
	deltaX: number,
	deltaY: number,
	imageWidth: number,
	imageHeight: number,
	keepAspect = false,
): BlurRegion {
	const left = region.x;
	const right = region.x + region.width;
	const top = region.y;
	const bottom = region.y + region.height;
	const movesWest = handle.includes("w");
	const movesEast = handle.includes("e");
	const movesNorth = handle.includes("n");
	const movesSouth = handle.includes("s");
	const anchorX = movesWest ? right : left;
	const anchorY = movesNorth ? bottom : top;
	let edgeX: number | null = anchorX === left ? right : left;
	let edgeY: number | null = anchorY === top ? bottom : top;
	let otherLeft = left;
	let otherRight = right;
	let otherTop = top;
	let otherBottom = bottom;

	if (keepAspect && (movesWest || movesEast) && (movesNorth || movesSouth)) {
		// Corner: scale both sides together from the fixed corner.
		const rawWidth = (movesWest ? left : right) + deltaX - anchorX;
		const rawHeight = (movesNorth ? top : bottom) + deltaY - anchorY;
		const signX = rawWidth === 0 ? (movesWest ? -1 : 1) : Math.sign(rawWidth);
		const signY = rawHeight === 0 ? (movesNorth ? -1 : 1) : Math.sign(rawHeight);
		const room = Math.min(
			(signX > 0 ? imageWidth - anchorX : anchorX) / region.width,
			(signY > 0 ? imageHeight - anchorY : anchorY) / region.height,
		);
		const wanted = Math.max(
			Math.abs(rawWidth) / region.width,
			Math.abs(rawHeight) / region.height,
		);
		const floor = Math.max(
			BLUR_MIN_REGION_SIZE / region.width,
			BLUR_MIN_REGION_SIZE / region.height,
		);
		const scale = Math.max(floor, Math.min(wanted, room));
		edgeX = placeEdge(anchorX, anchorX + signX * region.width * scale, imageWidth);
		edgeY = placeEdge(anchorY, anchorY + signY * region.height * scale, imageHeight);
	} else {
		if (movesWest || movesEast) {
			edgeX = placeEdge(anchorX, (movesWest ? left : right) + deltaX, imageWidth);
		}
		if (movesNorth || movesSouth) {
			edgeY = placeEdge(anchorY, (movesNorth ? top : bottom) + deltaY, imageHeight);
		}
		if (keepAspect && edgeX !== null && edgeY !== null) {
			// Edge handle: the untouched axis scales around its center.
			const horizontal = movesWest || movesEast;
			const ratio = region.width / region.height;
			if (horizontal) {
				const centerY = region.y + region.height / 2;
				const wanted = Math.abs(edgeX - anchorX) / ratio;
				const height = Math.max(
					BLUR_MIN_REGION_SIZE,
					Math.min(wanted, 2 * Math.min(centerY, imageHeight - centerY)),
				);
				const scale = height / region.height;
				edgeX = placeEdge(
					anchorX,
					anchorX + Math.sign(edgeX - anchorX) * region.width * scale,
					imageWidth,
				);
				otherTop = Math.round(centerY - height / 2);
				otherBottom = Math.round(centerY + height / 2);
			} else {
				const centerX = region.x + region.width / 2;
				const wanted = Math.abs(edgeY - anchorY) * ratio;
				const width = Math.max(
					BLUR_MIN_REGION_SIZE,
					Math.min(wanted, 2 * Math.min(centerX, imageWidth - centerX)),
				);
				const scale = width / region.width;
				edgeY = placeEdge(
					anchorY,
					anchorY + Math.sign(edgeY - anchorY) * region.height * scale,
					imageHeight,
				);
				otherLeft = Math.round(centerX - width / 2);
				otherRight = Math.round(centerX + width / 2);
			}
		}
	}
	if (edgeX === null || edgeY === null) return region;
	const xs = movesWest || movesEast ? [anchorX, edgeX] : [otherLeft, otherRight];
	const ys = movesNorth || movesSouth ? [anchorY, edgeY] : [otherTop, otherBottom];
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return (
		normalizeBlurRegion(
			{ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
			imageWidth,
			imageHeight,
		) ?? region
	);
}

/** Centered region of `size` source pixels (clamped to the image) for the "add region" action. */
export function centeredBlurRegion(
	imageWidth: number,
	imageHeight: number,
	size: { width: number; height: number },
): BlurRegion | null {
	const width = Math.min(imageWidth, size.width);
	const height = Math.min(imageHeight, size.height);
	return normalizeBlurRegion(
		{
			x: Math.floor((imageWidth - width) / 2),
			y: Math.floor((imageHeight - height) / 2),
			width,
			height,
		},
		imageWidth,
		imageHeight,
	);
}

/** Document update that sets the geometry of one new-style blur region and nothing else. */
export function setBlurRegion(id: string | null, region: BlurRegion) {
	return (document: ScreenshotDocument): ScreenshotDocument => {
		const index = id ? document.annotations.findIndex((item) => item.id === id) : -1;
		const target = index >= 0 ? document.annotations[index] : null;
		if (!target || !isTiledBlur(target)) return document;
		if (
			target.x === region.x &&
			target.y === region.y &&
			target.width === region.width &&
			target.height === region.height
		) {
			return document;
		}
		const annotations = [...document.annotations];
		annotations[index] = { ...target, ...region };
		return { ...document, annotations };
	};
}

/** Document update that removes one new-style blur region. */
export function removeBlurRegion(id: string | null) {
	return (document: ScreenshotDocument): ScreenshotDocument => {
		if (!findTiledBlur(document.annotations, id)) return document;
		return { ...document, annotations: document.annotations.filter((item) => item.id !== id) };
	};
}

export type BlurSelectionView = {
	padding: number;
	layout: DeviceLayout | null;
	/** Forward tilt homography (flat card to projected quad), null when flat. */
	tilt: Homography | null;
};

/** Source pixel to canvas pixel, matching how the base render places and warps the image. */
export function blurImagePointToCanvas(point: Point, view: BlurSelectionView): Point {
	const { layout, tilt, padding } = view;
	if (layout) {
		const placed = imagePointToCanvasPoint(point.x, point.y, layout);
		if (!tilt) return placed;
		const warped = applyHomography(tilt, {
			x: placed.x - layout.deviceX,
			y: placed.y - layout.deviceY,
		});
		return { x: warped.x + layout.deviceX, y: warped.y + layout.deviceY };
	}
	const warped = tilt ? applyHomography(tilt, point) : point;
	return { x: warped.x + padding, y: warped.y + padding };
}

const ELLIPSE_SEGMENTS = 48;

/**
 * Draws the selection outline and resize handles of one region on the draft layer. The layer is
 * view state only: it is never part of the saved document or of an export.
 * `handleSize` and `lineWidth` are in canvas pixels (callers divide by the display scale).
 */
export function drawBlurSelection(
	ctx: CanvasRenderingContext2D,
	region: BlurRegion,
	shape: BlurShape | undefined,
	view: BlurSelectionView,
	handleSize: number,
	lineWidth: number,
) {
	const map = (point: Point) => blurImagePointToCanvas(point, view);
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.lineJoin = "miter";
	const trace = (points: Point[]) => {
		ctx.beginPath();
		points.forEach((point, index) => {
			const mapped = map(point);
			if (index === 0) ctx.moveTo(mapped.x, mapped.y);
			else ctx.lineTo(mapped.x, mapped.y);
		});
		ctx.closePath();
	};
	const corners = [
		{ x: region.x, y: region.y },
		{ x: region.x + region.width, y: region.y },
		{ x: region.x + region.width, y: region.y + region.height },
		{ x: region.x, y: region.y + region.height },
	];
	const outline = (color: string, width: number, dash: number[]) => {
		ctx.strokeStyle = color;
		ctx.lineWidth = width;
		ctx.setLineDash(dash);
		trace(corners);
		ctx.stroke();
		if (shape === "ellipse") {
			const points = Array.from({ length: ELLIPSE_SEGMENTS }, (_, index) => {
				const angle = (index / ELLIPSE_SEGMENTS) * Math.PI * 2;
				return {
					x: region.x + region.width / 2 + (Math.cos(angle) * region.width) / 2,
					y: region.y + region.height / 2 + (Math.sin(angle) * region.height) / 2,
				};
			});
			trace(points);
			ctx.stroke();
		}
	};
	// Dark under-stroke keeps the outline visible on light and dark screenshots.
	outline("rgba(0,0,0,0.55)", lineWidth * 3, []);
	outline("#60a5fa", lineWidth, [lineWidth * 4, lineWidth * 3]);
	ctx.setLineDash([]);
	ctx.fillStyle = "#ffffff";
	ctx.strokeStyle = "#3b82f6";
	ctx.lineWidth = lineWidth;
	for (const handle of BLUR_HANDLES) {
		const center = map(blurHandlePoint(region, handle));
		ctx.fillRect(center.x - handleSize / 2, center.y - handleSize / 2, handleSize, handleSize);
		ctx.strokeRect(
			center.x - handleSize / 2,
			center.y - handleSize / 2,
			handleSize,
			handleSize,
		);
	}
	ctx.restore();
}
