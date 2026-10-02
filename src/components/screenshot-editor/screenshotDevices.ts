import iphoneChrome from "../../assets/device-frames/iphone-17-pro.png";
import {
	MACBOOK_MOCKFRAME_SCREEN,
	MACBOOK_MOCKFRAME_VIEWBOX,
} from "./deviceChromeMacbook";

export type ScreenshotDeviceModel = "macbook" | "iphone";
export type ScreenshotDeviceContentMode = "fit" | "fill";

export type ScreenshotDevice = {
	model: ScreenshotDeviceModel;
	contentMode: ScreenshotDeviceContentMode;
	/** -1..1 pan inside overflow; ignored for fit */
	panX: number;
	panY: number;
};

export type DeviceChromeKind = "procedural" | "png";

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

/** Mac: react-mockframe procedural; iPhone: Apple Product Bezels — see geometry.json */
export const DEVICE_TEMPLATES: Record<ScreenshotDeviceModel, DeviceTemplate> = {
	macbook: {
		model: "macbook",
		chromeKind: "procedural",
		viewBox: { ...MACBOOK_MOCKFRAME_VIEWBOX },
		screen: { ...MACBOOK_MOCKFRAME_SCREEN },
		outerRadius: 20,
		chromeSrc: "",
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

/** Size device so screen fits the image (fit); chrome scales with the screen. */
export function computeDeviceLayout(
	imageWidth: number,
	imageHeight: number,
	padding: number,
	device: Pick<ScreenshotDevice, "model">,
): DeviceLayout {
	const template = DEVICE_TEMPLATES[device.model];
	const aspect = template.screen.width / template.screen.height;

	let screenWidth: number;
	let screenHeight: number;

	if (imageWidth / imageHeight > aspect) {
		screenWidth = imageWidth;
		screenHeight = imageWidth / aspect;
	} else {
		screenHeight = imageHeight;
		screenWidth = imageHeight * aspect;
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

export function isProceduralDeviceChrome(model: ScreenshotDeviceModel): boolean {
	return DEVICE_TEMPLATES[model].chromeKind === "procedural";
}

export function loadDeviceChrome(model: ScreenshotDeviceModel): Promise<HTMLImageElement> {
	if (isProceduralDeviceChrome(model)) {
		return Promise.resolve(document.createElement("img"));
	}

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
	if (isProceduralDeviceChrome(model)) return null;
	const image = chromeImageCache.get(model);
	if (image?.complete && image.naturalWidth > 0) return image;
	return null;
}
