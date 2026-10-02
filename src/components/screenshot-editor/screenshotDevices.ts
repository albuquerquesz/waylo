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

/** Place image inside the screen cutout (fit = letterbox, cover = crop like modern Mac display). */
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

/** MacBook mockups use cover so letterboxing does not mimic pre-notch thick bezels. */
export function screenPlacementMode(model: ScreenshotDeviceModel): ScreenPlacementMode {
	return model === "macbook" ? "cover" : "fit";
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
 * Fit grows the screen until the whole image fits at 1:1.
 * Cover (Mac) keeps 1:1 pixels and crops the overflow so text is not upscaled.
 */
export function computeDeviceLayout(
	imageWidth: number,
	imageHeight: number,
	padding: number,
	device: Pick<ScreenshotDevice, "model">,
): DeviceLayout {
	const template = DEVICE_TEMPLATES[device.model];
	const aspect = template.screen.width / template.screen.height;
	const cover = screenPlacementMode(device.model) === "cover";
	const imageWider = imageWidth / imageHeight > aspect;

	let screenWidth: number;
	let screenHeight: number;

	if (imageWider === cover) {
		screenHeight = imageHeight;
		screenWidth = imageHeight * aspect;
	} else {
		screenWidth = imageWidth;
		screenHeight = imageWidth / aspect;
	}

	const unit = screenWidth / template.screen.width;
	const deviceWidth = template.viewBox.width * unit;
	const deviceHeight = template.viewBox.height * unit;
	const screenX = padding + template.screen.x * unit;
	const screenY = padding + template.screen.y * unit;
	const screenRadius = template.screen.radius * unit;
	const deviceRadius = template.outerRadius * unit;
	const placement = placeImageInScreen(
		imageWidth,
		imageHeight,
		screenWidth,
		screenHeight,
		screenPlacementMode(device.model),
	);

	return {
		padding,
		canvasWidth: deviceWidth + padding * 2,
		canvasHeight: deviceHeight + padding * 2,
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
		imageX: screenX + placement.x,
		imageY: screenY + placement.y,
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
