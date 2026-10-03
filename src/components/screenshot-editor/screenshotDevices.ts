import macbookChrome from "../../assets/device-frames/macbook-air-m5.png";
import iphoneChrome from "../../assets/device-frames/iphone-17-pro.png";

export type ScreenshotDeviceModel = "macbook" | "iphone";
export type ScreenshotDeviceContentMode = "fit" | "fill";

export type ScreenshotDevice = {
	model: ScreenshotDeviceModel;
	contentMode: ScreenshotDeviceContentMode;
	/** -1..1 pan inside overflow; ignored for fit */
	panX: number;
	panY: number;
};

export type DeviceChromeKind = "png";

export type DeviceTemplate = {
	model: ScreenshotDeviceModel;
	chromeKind: DeviceChromeKind;
	/** Full device frame size (px) */
	viewBox: { width: number; height: number };
	/** Screen cutout rect in frame coordinates (px) */
	screen: { x: number; y: number; width: number; height: number; radius: number };
	/** Fully transparent rectangle for content, excluding camera cutouts (frame px). */
	contentRect?: { x: number; y: number; width: number; height: number };
	/** Approximate outer corner radius for shadow (frame px) */
	outerRadius: number;
	/** PNG chrome URL when chromeKind is png */
	chromeSrc: string;
};

/** Apple Product Bezels; see src/assets/device-frames/geometry.json */
export const DEVICE_TEMPLATES: Record<ScreenshotDeviceModel, DeviceTemplate> = {
	macbook: {
		model: "macbook",
		chromeKind: "png",
		viewBox: { width: 3400, height: 2240 },
		screen: { x: 420, y: 288, width: 2560, height: 1664, radius: 56 },
		contentRect: { x: 420, y: 345, width: 2560, height: 1607 },
		outerRadius: 80,
		chromeSrc: macbookChrome,
	},
	iphone: {
		model: "iphone",
		chromeKind: "png",
		viewBox: { width: 1350, height: 2760 },
		screen: { x: 72, y: 69, width: 1206, height: 2622, radius: 196 },
		outerRadius: 215,
		chromeSrc: iphoneChrome,
	},
};

export function normalizeScreenshotDevice(
	device: ScreenshotDevice | null | undefined,
): ScreenshotDevice | null {
	if (!device) return null;
	if (device.model !== "macbook" && device.model !== "iphone") return null;
	return {
		model: device.model,
		contentMode: "fit",
		panX: 0,
		panY: 0,
	};
}

export type ContentPlacement = {
	scale: number;
	x: number;
	y: number;
	width: number;
	height: number;
};

export type ScreenPlacementMode = "fit" | "cover";

/** Place image inside the screen cutout (fit = letterbox, cover = crop). */
export function placeImageInScreen(
	imageWidth: number,
	imageHeight: number,
	screenWidth: number,
	screenHeight: number,
	mode: ScreenPlacementMode = "fit",
): ContentPlacement {
	if (imageWidth <= 0 || imageHeight <= 0 || screenWidth <= 0 || screenHeight <= 0) {
		return { scale: 1, x: 0, y: 0, width: screenWidth, height: screenHeight };
	}

	const scale =
		mode === "cover"
			? Math.max(screenWidth / imageWidth, screenHeight / imageHeight)
			: Math.min(screenWidth / imageWidth, screenHeight / imageHeight);
	const width = imageWidth * scale;
	const height = imageHeight * scale;
	return {
		scale,
		x: (screenWidth - width) / 2,
		y: (screenHeight - height) / 2,
		width,
		height,
	};
}

export type DeviceLayout = {
	padding: number;
	canvasWidth: number;
	canvasHeight: number;
	deviceX: number;
	deviceY: number;
	deviceWidth: number;
	deviceHeight: number;
	deviceRadius: number;
	screenX: number;
	screenY: number;
	screenWidth: number;
	screenHeight: number;
	screenRadius: number;
	placement: ContentPlacement;
	/** Absolute canvas origin of the drawn image */
	imageX: number;
	imageY: number;
	template: DeviceTemplate;
};

/**
 * Size the device around the screenshot.
 * Grow the device until the whole image fits at 1:1.
 * Safe content rectangles reserve a one-pixel gutter for integer placement.
 */
export function computeDeviceLayout(
	imageWidth: number,
	imageHeight: number,
	padding: number,
	device: Pick<ScreenshotDevice, "model">,
): DeviceLayout {
	const template = DEVICE_TEMPLATES[device.model];
	const content = template.contentRect ?? template.screen;
	const gutter = template.contentRect ? 1 : 0;
	const unit = Math.max(
		(imageWidth + gutter * 2) / content.width,
		(imageHeight + gutter * 2) / content.height,
	);
	const screenWidth = template.screen.width * unit;
	const screenHeight = template.screen.height * unit;
	const deviceWidth = template.viewBox.width * unit;
	const deviceHeight = template.viewBox.height * unit;
	const screenX = padding + template.screen.x * unit;
	const screenY = padding + template.screen.y * unit;
	const screenRadius = template.screen.radius * unit;
	const deviceRadius = template.outerRadius * unit;
	let imageX = padding + content.x * unit + (content.width * unit - imageWidth) / 2;
	let imageY = padding + content.y * unit + (content.height * unit - imageHeight) / 2;
	if (template.contentRect) {
		imageX = Math.round(imageX);
		imageY = Math.round(imageY);
	}
	const placement = {
		scale: 1,
		x: imageX - screenX,
		y: imageY - screenY,
		width: imageWidth,
		height: imageHeight,
	};

	return {
		padding,
		canvasWidth: template.contentRect
			? Math.ceil(deviceWidth + padding * 2)
			: deviceWidth + padding * 2,
		canvasHeight: template.contentRect
			? Math.ceil(deviceHeight + padding * 2)
			: deviceHeight + padding * 2,
		deviceX: padding,
		deviceY: padding,
		deviceWidth,
		deviceHeight,
		deviceRadius,
		screenX,
		screenY,
		screenWidth,
		screenHeight,
		screenRadius,
		placement,
		imageX,
		imageY,
		template,
	};
}

/** Map canvas-local point (image-space relative to padding in legacy mode) helpers. */
export function canvasPointToImagePoint(
	canvasX: number,
	canvasY: number,
	layout: DeviceLayout,
): { x: number; y: number } {
	return {
		x: (canvasX - layout.imageX) / layout.placement.scale,
		y: (canvasY - layout.imageY) / layout.placement.scale,
	};
}

export function imagePointToCanvasPoint(
	imageX: number,
	imageY: number,
	layout: DeviceLayout,
): { x: number; y: number } {
	return {
		x: layout.imageX + imageX * layout.placement.scale,
		y: layout.imageY + imageY * layout.placement.scale,
	};
}

const chromeImageCache = new Map<ScreenshotDeviceModel, HTMLImageElement>();
const chromeLoadCache = new Map<ScreenshotDeviceModel, Promise<HTMLImageElement>>();

export function loadDeviceChrome(model: ScreenshotDeviceModel): Promise<HTMLImageElement> {
	const cached = chromeImageCache.get(model);
	if (cached?.complete && cached.naturalWidth > 0) return Promise.resolve(cached);

	const pending = chromeLoadCache.get(model);
	if (pending) return pending;

	const load = new Promise<HTMLImageElement>((resolve, reject) => {
		const image = new Image();
		image.onload = () => {
			chromeImageCache.set(model, image);
			chromeLoadCache.delete(model);
			resolve(image);
		};
		image.onerror = () => {
			chromeLoadCache.delete(model);
			reject(new Error(`Failed to load device chrome: ${model}`));
		};
		image.src = DEVICE_TEMPLATES[model].chromeSrc;
	});
	chromeLoadCache.set(model, load);
	return load;
}

export function getCachedDeviceChrome(model: ScreenshotDeviceModel): HTMLImageElement | null {
	const image = chromeImageCache.get(model);
	if (image?.complete && image.naturalWidth > 0) return image;
	return null;
}
