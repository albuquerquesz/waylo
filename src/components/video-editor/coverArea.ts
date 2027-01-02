import { type AnnotationRegion, type CropRegion, DEFAULT_CROP_REGION } from "./types";

/** In percentages of the frame, as annotations store it. */
export type AnnotationArea = Pick<AnnotationRegion, "position" | "size">;

const CLICK_TOLERANCE_PERCENT = 0.01;

/** Describes the same piece of the recording relative to another crop. */
function changeCrop({ position, size }: AnnotationArea, from: CropRegion, to: CropRegion) {
	const scaleX = from.width / to.width;
	const scaleY = from.height / to.height;
	return {
		position: {
			x: ((from.x - to.x) / to.width) * 100 + position.x * scaleX,
			y: ((from.y - to.y) / to.height) * 100 + position.y * scaleY,
		},
		size: { width: size.width * scaleX, height: size.height * scaleY },
	};
}

/** Null when nothing of it is in the frame. */
function clipToFrame({ position, size }: AnnotationArea): AnnotationArea | null {
	const x = Math.max(0, position.x);
	const y = Math.max(0, position.y);
	const width = Math.min(100, position.x + size.width) - x;
	const height = Math.min(100, position.y + size.height) - y;
	return width > 0 && height > 0 ? { position: { x, y }, size: { width, height } } : null;
}

function isSameCrop(a: CropRegion, b: CropRegion) {
	return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Where a cover is in the frame, which shows only the cropped part of the recording. */
function getShownArea(cover: AnnotationRegion, crop: CropRegion): AnnotationArea | null {
	if (!cover.crop || isSameCrop(cover.crop, crop)) return cover;
	return clipToFrame(changeCrop(cover, cover.crop, crop));
}

/**
 * Covers stay over the content they hide when the crop changes, and are left out when that
 * content is. Other annotations belong to the frame, and stay where they are in it.
 */
export function projectCovers(
	annotations: AnnotationRegion[],
	crop: CropRegion,
): AnnotationRegion[] {
	return annotations.flatMap((annotation) => {
		if (annotation.type !== "blur") return annotation;
		const shown = getShownArea(annotation, crop);
		return shown ? { ...annotation, position: shown.position, size: shown.size } : [];
	});
}

/** Moves or resizes an annotation to an area of the frame. */
export function placeInFrame(
	annotation: AnnotationRegion,
	area: AnnotationArea,
	crop: CropRegion,
): AnnotationRegion {
	if (annotation.type !== "blur") return { ...annotation, ...area };

	const shown = getShownArea(annotation, crop) ?? area;
	const whole = changeCrop(annotation, annotation.crop ?? crop, crop);
	// Each side moves as much as the person moved it. What the crop hides of the cover is kept.
	const left = area.position.x - shown.position.x;
	const top = area.position.y - shown.position.y;
	const width = area.size.width - shown.size.width;
	const height = area.size.height - shown.size.height;
	if ([left, top, width, height].every((delta) => Math.abs(delta) < CLICK_TOLERANCE_PERCENT)) {
		return annotation;
	}
	const moved = clipToFrame(
		changeCrop(
			{
				position: { x: whole.position.x + left, y: whole.position.y + top },
				size: { width: whole.size.width + width, height: whole.size.height + height },
			},
			crop,
			DEFAULT_CROP_REGION,
		),
	);
	return moved ? { ...annotation, ...moved, crop: { ...DEFAULT_CROP_REGION } } : annotation;
}

/** Keeps an annotation where it is in the frame when it becomes a cover, or stops being one. */
export function changeAnnotationType(
	annotation: AnnotationRegion,
	type: AnnotationRegion["type"],
	crop: CropRegion,
): AnnotationRegion {
	if (type === annotation.type) return annotation;
	if (type === "blur") return { ...annotation, type, crop: { ...crop } };
	if (annotation.type !== "blur") return { ...annotation, type };
	const { position, size } = getShownArea(annotation, crop) ?? annotation;
	return { ...annotation, type, position, size, crop: undefined };
}
