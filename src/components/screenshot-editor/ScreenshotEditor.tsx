import {
	ArrowClockwiseIcon,
	ArrowCounterClockwiseIcon,
	ArrowUpRightIcon,
	CircleIcon,
	CursorIcon,
	DropHalfIcon,
	HighlighterIcon,
	PaletteIcon,
	PencilSimpleIcon,
	RectangleIcon,
	TextTIcon,
} from "@phosphor-icons/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useI18n, useScopedT } from "../../contexts/I18nContext";
import type {
	ScreenshotAnnotation,
	ScreenshotDevice,
	ScreenshotDeviceModel,
	ScreenshotDocument,
} from "../../lib/tauriApi";
import { tauriApi } from "../../lib/tauriApi";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { GradientPicker } from "./GradientPicker";
import { ImageBackgroundPicker } from "./ImageBackgroundPicker";
import {
	getScreenshotBackgroundImage,
	loadScreenshotBackgroundImage,
	screenshotBackgroundLoadUrl,
} from "./screenshotBackgrounds";
import {
	BLUR_LOW_STRENGTH_BELOW,
	BLUR_STRENGTH_MAX,
	BLUR_STRENGTH_MIN,
	type BlurMode,
	type BlurRegion,
	type BlurSettings,
	type BlurShape,
	blurControlSettings,
	normalizeBlurRegion,
	parseBlurSettings,
	releaseBlurTiles,
	releaseBlurTilesFor,
	updateBlurAnnotation,
} from "./screenshotBlur";
import {
	BLUR_HANDLE_DRAW_PX,
	BLUR_HANDLE_HIT_PX,
	BLUR_HIT_TOLERANCE_PX,
	type BlurHandle,
	type BlurSelectionView,
	blurRegionOf,
	centeredBlurRegion,
	cursorForBlurHandle,
	drawBlurSelection,
	findTiledBlur,
	hitTestBlurHandle,
	hitTestBlurRegions,
	moveBlurRegion,
	removeBlurRegion,
	resizeBlurRegion,
	setBlurRegion,
} from "./screenshotBlurSelection";
import {
	canvasSizeForDocument,
	drawScreenshotDocument,
	drawScreenshotDraft,
	releaseScreenshotScratchCanvases,
	type ScreenshotPoint,
} from "./screenshotCanvas";
import {
	canvasPointToImagePoint,
	computeDeviceLayout,
	type DeviceLayout,
	loadDeviceChrome,
	normalizeScreenshotDevice,
	normalizeScreenshotDocumentDevice,
	panScreenshotContent,
} from "./screenshotDevices";
import { screenshotExportSize } from "./screenshotExport";
import { createScreenshotHistory, screenshotHistoryReducer } from "./screenshotHistory";
import {
	applyHomography,
	type Homography,
	homographyFromRect,
	invertHomography,
	isFlatTilt,
	normalizeTilt,
	tiltQuad,
} from "./screenshotPerspective";
import { TiltPicker } from "./TiltPicker";
import { useScreenshotViewport } from "./useScreenshotViewport";
import { getWebRecaptureRequest } from "./webCaptureProfiles";

type Tool = "select" | "rectangle" | "ellipse" | "arrow" | "pen" | "highlighter" | "blur" | "text";
type DrawingTool = Exclude<Tool, "select" | "text">;
type DrawingGesture = {
	pointerId: number;
	type: DrawingTool;
	start: ScreenshotPoint;
	end: ScreenshotPoint;
	points: ScreenshotPoint[];
	color: string;
	blur: BlurSettings;
};

/** Dragging an existing blur region. Lives in a ref: it is view state, not document state. */
type BlurEditGesture = {
	pointerId: number;
	id: string;
	start: ScreenshotPoint;
	region: BlurRegion;
	shape: BlurShape | undefined;
	/** Set when a resize handle was pressed; otherwise the gesture moves the region. */
	handle?: BlurHandle;
};

type PanGesture = {
	pointerId: number;
	start: ScreenshotPoint;
	layout: DeviceLayout;
	device: ScreenshotDevice;
	moved?: boolean;
};

const TOOLS = [
	{ id: "select", icon: CursorIcon },
	{ id: "rectangle", icon: RectangleIcon },
	{ id: "ellipse", icon: CircleIcon },
	{ id: "arrow", icon: ArrowUpRightIcon },
	{ id: "pen", icon: PencilSimpleIcon },
	{ id: "highlighter", icon: HighlighterIcon },
	{ id: "blur", icon: DropHalfIcon },
	{ id: "text", icon: TextTIcon },
] as const;

// Only the JSON sidecar autosaves; the full-quality PNG is written by Save and Copy.
const AUTOSAVE_DELAY_MS = 600;

const COLORS = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#0a84ff", "#af52de", "#ffffff"];

const DEVICE_OPTIONS: Array<{ id: "none" | ScreenshotDeviceModel; labelKey: string }> = [
	{ id: "none", labelKey: "screenshot.deviceNone" },
	{ id: "macbook", labelKey: "screenshot.deviceMacbook" },
	{ id: "iphone", labelKey: "screenshot.deviceIphone" },
];

const defaultDocument = (imagePath: string): ScreenshotDocument => ({
	version: 1,
	source: { path: imagePath, width: 1, height: 1 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations: [],
});

function withDevice(device: ScreenshotDevice | null) {
	return (current: ScreenshotDocument): ScreenshotDocument => ({
		...current,
		frame: { ...current.frame, device },
	});
}

const BLUR_SETTINGS_KEY = "waylo.screenshot.blurSettings";
const BLUR_MODES: Array<{ id: BlurMode; labelKey: string }> = [
	{ id: "pixelate", labelKey: "screenshot.blurModePixelate" },
	{ id: "soft", labelKey: "screenshot.blurModeSoft" },
];
const BLUR_SHAPES: Array<{ id: BlurShape; labelKey: string }> = [
	{ id: "rect", labelKey: "screenshot.blurShapeRect" },
	{ id: "ellipse", labelKey: "screenshot.blurShapeEllipse" },
];

function loadBlurSettings(): BlurSettings {
	try {
		return parseBlurSettings(window.localStorage.getItem(BLUR_SETTINGS_KEY));
	} catch {
		return parseBlurSettings(null);
	}
}

function saveBlurSettings(settings: BlurSettings) {
	try {
		window.localStorage.setItem(BLUR_SETTINGS_KEY, JSON.stringify(settings));
	} catch {
		/* the last used level is a convenience only */
	}
}

function gestureAnnotation(
	gesture: DrawingGesture,
	id: string,
	imageSize?: { width: number; height: number },
): ScreenshotAnnotation {
	if (gesture.type === "blur") {
		const area = {
			x: gesture.start.x,
			y: gesture.start.y,
			width: gesture.end.x - gesture.start.x,
			height: gesture.end.y - gesture.start.y,
		};
		// New regions are stored inside the image as whole pixels, like the renderer draws them.
		const region = imageSize
			? normalizeBlurRegion(area, imageSize.width, imageSize.height)
			: null;
		return {
			id,
			type: "blur",
			...(region ?? area),
			mode: gesture.blur.mode,
			strength: gesture.blur.strength,
			shape: gesture.blur.shape,
		};
	}
	return {
		id,
		type: gesture.type,
		x: gesture.start.x,
		y: gesture.start.y,
		width: gesture.end.x - gesture.start.x,
		height: gesture.end.y - gesture.start.y,
		points:
			gesture.type === "pen" || gesture.type === "highlighter"
				? [...gesture.points]
				: undefined,
		color: gesture.color,
	};
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
	return (
		target instanceof HTMLInputElement &&
		["text", "search", "email", "url", "tel", "password", "number"].includes(target.type)
	);
}

/** Keys that belong to focused form controls (sliders, selects, text fields) are never stolen. */
function isFormControlTarget(target: EventTarget | null): boolean {
	return (
		isEditableTarget(target) ||
		target instanceof HTMLInputElement ||
		target instanceof HTMLSelectElement ||
		target instanceof HTMLTextAreaElement
	);
}

const NUDGE_KEYS: Record<string, [number, number]> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};
const BLUR_NEW_REGION_MIN = 48;
const NUDGE_STEP = 1;
const NUDGE_STEP_LARGE = 10;

export default function ScreenshotEditor() {
	const imagePath = new URLSearchParams(window.location.search).get("imagePath") || "";
	const sidecarPath = imagePath.replace(/\.png$/i, ".waylo.json");
	const editedPath = imagePath.replace(/\.png$/i, "-edited.png");
	const t = useScopedT("editor");
	const { t: translate } = useI18n();
	const [history, dispatch] = useReducer(screenshotHistoryReducer, imagePath, (path) =>
		createScreenshotHistory(defaultDocument(path)),
	);
	const document = history.current;
	const [tool, setTool] = useState<Tool>("select");
	const [color, setColor] = useState(COLORS[0]);
	const [colorOpen, setColorOpen] = useState(false);
	const [blurSettings, setBlurSettings] = useState(loadBlurSettings);
	const blurSettingsRef = useRef(blurSettings);
	blurSettingsRef.current = blurSettings;
	// Selection is view state: it never enters the document or the undo history.
	const [selectedBlurState, setSelectedBlurState] = useState<string | null>(null);
	const selectedBlur = findTiledBlur(document.annotations, selectedBlurState);
	const selectedBlurId = selectedBlur?.id ?? null;
	const [hoverCursor, setHoverCursor] = useState("");
	// Undo, redo, delete or a reload can remove the selected region; never keep a stale id.
	useEffect(() => {
		if (selectedBlurState && !selectedBlur) setSelectedBlurState(null);
	}, [selectedBlurState, selectedBlur]);
	const [imageUrl, setImageUrl] = useState("");
	const [imageReady, setImageReady] = useState(false);
	const [message, setMessage] = useState("");
	const [openingRecapture, setOpeningRecapture] = useState(false);
	const recapturePendingRef = useRef(false);
	const [saveEpoch, setSaveEpoch] = useState(0);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const previewRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const gestureRef = useRef<DrawingGesture | null>(null);
	const panGestureRef = useRef<PanGesture | null>(null);
	const blurEditRef = useRef<BlurEditGesture | null>(null);
	const selectionRef = useRef<{ region: BlurRegion; shape: BlurShape | undefined } | null>(null);
	const displayScaleRef = useRef(1);
	const blurKeyRef = useRef<((event: KeyboardEvent) => void) | null>(null);
	const nudgingRef = useRef(false);
	const [isPanning, setIsPanning] = useState(false);
	const previewFrameRef = useRef<number | null>(null);
	const paddingRef = useRef(document.frame.padding);
	paddingRef.current = document.frame.padding;
	const device = normalizeScreenshotDevice(document.frame.device);
	const layoutRef = useRef<DeviceLayout | null>(null);
	const tilt = normalizeTilt(document.frame.tilt);
	const tiltRef = useRef(tilt);
	tiltRef.current = tilt;
	const inverseTiltRef = useRef<Homography | null>(null);
	const forwardTiltRef = useRef<Homography | null>(null);
	const lastSavedRef = useRef<ScreenshotDocument | null>(null);
	const [renderedDocument, setRenderedDocument] = useState<ScreenshotDocument | null>(null);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const [chromeEpoch, setChromeEpoch] = useState(0);
	const [backgroundEpoch, setBackgroundEpoch] = useState(0);
	const backgroundSrc =
		document.frame.background.kind === "image" ? document.frame.background.src : null;

	useEffect(() => {
		// A cached background is already painted by the document redraw.
		if (!backgroundSrc || getScreenshotBackgroundImage(backgroundSrc)) return;
		let active = true;
		let loadUrl: string;
		try {
			loadUrl = screenshotBackgroundLoadUrl(backgroundSrc, imagePath);
		} catch (error) {
			setMessage(String(error));
			return;
		}
		void loadScreenshotBackgroundImage(backgroundSrc, loadUrl)
			.then(() => {
				if (active) setBackgroundEpoch((value) => value + 1);
			})
			.catch((error) => {
				if (active) setMessage(String(error));
			});
		return () => {
			active = false;
		};
	}, [backgroundSrc, imagePath]);

	// Gesture draft plus the blur selection outline, both on the throwaway preview layer.
	const paintPreview = useCallback(() => {
		const canvas = previewRef.current;
		const image = imageRef.current;
		if (!canvas || !image) return;
		const gesture = gestureRef.current;
		drawScreenshotDraft(
			canvas,
			gesture
				? gestureAnnotation(gesture, "preview", {
						width: image.naturalWidth,
						height: image.naturalHeight,
					})
				: null,
			image,
			paddingRef.current,
			tiltRef.current,
			layoutRef.current,
		);
		const selection = selectionRef.current;
		const ctx = canvas.getContext("2d");
		if (!selection || !ctx || displayScaleRef.current <= 0) return;
		const unit = 1 / displayScaleRef.current;
		const view: BlurSelectionView = {
			padding: paddingRef.current,
			layout: layoutRef.current,
			tilt: forwardTiltRef.current,
		};
		drawBlurSelection(
			ctx,
			selection.region,
			selection.shape,
			view,
			BLUR_HANDLE_DRAW_PX * unit,
			1.5 * unit,
		);
	}, []);

	const clearPreview = useCallback(() => {
		if (previewFrameRef.current !== null) {
			window.cancelAnimationFrame(previewFrameRef.current);
			previewFrameRef.current = null;
		}
		paintPreview();
	}, [paintPreview]);

	const cancelDrawing = useCallback(() => {
		const gesture = gestureRef.current;
		const pan = panGestureRef.current;
		const edit = blurEditRef.current;
		gestureRef.current = null;
		panGestureRef.current = null;
		blurEditRef.current = null;
		if (pan || edit) dispatch({ type: "cancel" });
		if (pan) setIsPanning(false);
		const canvas = previewRef.current;
		const pointerId = gesture?.pointerId ?? pan?.pointerId ?? edit?.pointerId;
		if (pointerId !== undefined && canvas?.hasPointerCapture(pointerId)) {
			canvas.releasePointerCapture(pointerId);
		}
		clearPreview();
	}, [clearPreview]);

	const schedulePreview = useCallback(() => {
		if (previewFrameRef.current !== null) return;
		previewFrameRef.current = window.requestAnimationFrame(() => {
			previewFrameRef.current = null;
			paintPreview();
		});
	}, [paintPreview]);

	useEffect(() => {
		if (!device) return;
		let cancelled = false;
		void loadDeviceChrome(device.model)
			.then(() => {
				if (!cancelled) setChromeEpoch((value) => value + 1);
			})
			.catch(() => {
				/* chrome optional for first paint */
			});
		return () => {
			cancelled = true;
		};
	}, [device?.model]);

	useEffect(() => {
		let active = true;
		void Promise.all([
			tauriApi.loadScreenshotDocument(sidecarPath),
			tauriApi.getLocalMediaUrl(imagePath),
		])
			.then(([loaded, media]) => {
				if (!active) return;
				cancelDrawing();
				setImageReady(false);
				const normalized = normalizeScreenshotDocumentDevice(loaded);
				const isWeb = loaded.capture?.kind === "web";
				lastSavedRef.current = isWeb ? null : loaded;
				setRenderedDocument(isWeb ? null : normalized);
				dispatch({ type: "load", document: normalized });
				setImageUrl(media.url);
				setMessage("");
			})
			.catch((error) => {
				if (active) setMessage(String(error));
			});
		return () => {
			active = false;
			cancelDrawing();
		};
	}, [imagePath, sidecarPath, cancelDrawing]);

	useEffect(() => releaseBlurTiles, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: epochs redraw asynchronously loaded canvas assets.
	useEffect(() => {
		const base = canvasRef.current;
		const preview = previewRef.current;
		const image = imageRef.current;
		if (!imageReady || !base || !preview || !image || image.naturalWidth === 0) return;
		const activeDevice = normalizeScreenshotDevice(document.frame.device);
		layoutRef.current = activeDevice
			? computeDeviceLayout(
					image.naturalWidth,
					image.naturalHeight,
					document.frame.padding,
					activeDevice,
				)
			: null;
		// Coalesce bursts of slider and color-input previews into one redraw per frame.
		const frame = window.requestAnimationFrame(() => {
			drawScreenshotDocument(base, image, document);
			if (preview.width !== base.width) preview.width = base.width;
			if (preview.height !== base.height) preview.height = base.height;
			paintPreview();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [document, imageReady, paintPreview, chromeEpoch, backgroundEpoch]);

	const editing = history.transactionStart !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: saveEpoch rechecks the saved-document ref after a stale asynchronous write.
	useEffect(() => {
		if (!imageReady || editing || document === lastSavedRef.current) return;
		let cancelled = false;
		const timer = window.setTimeout(async () => {
			try {
				await tauriApi.saveScreenshotDocument(sidecarPath, document);
				lastSavedRef.current = document;
				// A newer edit or undo arrived while writing; save its state next.
				if (cancelled) setSaveEpoch((value) => value + 1);
			} catch (error) {
				if (!cancelled) setMessage(String(error));
			}
		}, AUTOSAVE_DELAY_MS);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [document, imageReady, editing, sidecarPath, saveEpoch]);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				(gestureRef.current || panGestureRef.current || blurEditRef.current)
			) {
				event.preventDefault();
				cancelDrawing();
				return;
			}
			if (isEditableTarget(event.target) || event.altKey) return;
			blurKeyRef.current?.(event);
			const primary = event.ctrlKey !== event.metaKey;
			if (!primary) return;
			const key = event.key.toLowerCase();
			if (key === "s") {
				event.preventDefault();
				void saveRef.current();
			} else if (key === "z") {
				event.preventDefault();
				cancelDrawing();
				dispatch({ type: event.shiftKey ? "redo" : "undo" });
			} else if (key === "y" && event.ctrlKey && !event.shiftKey) {
				event.preventDefault();
				cancelDrawing();
				dispatch({ type: "redo" });
			}
		};
		// A burst of arrow key repeats is one undo step: it ends when the key is released.
		const endNudge = () => {
			if (!nudgingRef.current) return;
			nudgingRef.current = false;
			dispatch({ type: "finish" });
		};
		const handleKeyUp = (event: KeyboardEvent) => {
			if (event.key in NUDGE_KEYS) endNudge();
		};
		window.addEventListener("keydown", handleKeyDown);
		window.addEventListener("keyup", handleKeyUp);
		window.addEventListener("blur", endNudge);
		return () => {
			window.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("keyup", handleKeyUp);
			window.removeEventListener("blur", endNudge);
		};
	}, [cancelDrawing]);

	const selectBlur = (id: string | null) => {
		if (id === selectedBlurId) return;
		setSelectedBlurState(id);
		const selectedText = t("screenshot.blurRegionSelected");
		// The selection message goes away with the selection; other messages stay.
		setMessage((current) => (id ? selectedText : current === selectedText ? "" : current));
	};

	// Keyboard actions on the selected region; refreshed every render so it sees current state.
	blurKeyRef.current = (event) => {
		if (isFormControlTarget(event.target) || event.ctrlKey || event.metaKey) return;
		if (gestureRef.current || panGestureRef.current || blurEditRef.current) return;
		const image = imageRef.current;
		const target = selectedBlur;
		if (!target || !image || !imageReady) return;
		if (event.key === "Escape") {
			event.preventDefault();
			selectBlur(null);
		} else if (event.key === "Delete" || event.key === "Backspace") {
			event.preventDefault();
			dispatch({ type: "commit", update: removeBlurRegion(target.id) });
			setSelectedBlurState(null);
			setMessage(t("screenshot.blurRegionDeleted"));
		} else if (event.key in NUDGE_KEYS) {
			event.preventDefault();
			const [x, y] = NUDGE_KEYS[event.key];
			const step = event.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
			nudgingRef.current = true;
			dispatch({ type: "begin" });
			dispatch({
				type: "preview",
				update: (current) => {
					const region = findTiledBlur(current.annotations, target.id);
					if (!region) return current;
					return setBlurRegion(
						target.id,
						moveBlurRegion(
							blurRegionOf(region),
							x * step,
							y * step,
							image.naturalWidth,
							image.naturalHeight,
						),
					)(current);
				},
			});
		}
	};

	const addBlurRegion = () => {
		const image = imageRef.current;
		if (!image || !imageReady) return;
		cancelDrawing();
		const region = centeredBlurRegion(image.naturalWidth, image.naturalHeight, {
			width: Math.max(BLUR_NEW_REGION_MIN, Math.round(image.naturalWidth * 0.3)),
			height: Math.max(BLUR_NEW_REGION_MIN, Math.round(image.naturalHeight * 0.2)),
		});
		if (!region) return;
		const annotation: ScreenshotAnnotation = {
			id: crypto.randomUUID(),
			type: "blur",
			...region,
			mode: blurSettings.mode,
			strength: blurSettings.strength,
			shape: blurSettings.shape,
		};
		dispatch({
			type: "commit",
			update: (current) => ({
				...current,
				annotations: [...current.annotations, annotation],
			}),
		});
		setSelectedBlurState(annotation.id);
		setMessage(t("screenshot.blurRegionAdded"));
	};

	const canvasPointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const canvas = event.currentTarget;
		const rect = canvas.getBoundingClientRect();
		return {
			x: ((event.clientX - rect.left) * canvas.width) / rect.width,
			y: ((event.clientY - rect.top) * canvas.height) / rect.height,
		};
	};

	const devicePointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): ScreenshotPoint => {
		const canvasPoint = canvasPointFromEvent(event);
		const layout = layoutRef.current;
		const inverse = inverseTiltRef.current;
		if (layout) {
			let localX = canvasPoint.x;
			let localY = canvasPoint.y;
			if (inverse) {
				const unwarped = applyHomography(inverse, {
					x: canvasPoint.x - layout.deviceX,
					y: canvasPoint.y - layout.deviceY,
				});
				localX = unwarped.x + layout.deviceX;
				localY = unwarped.y + layout.deviceY;
			}
			return { x: localX, y: localY };
		}
		return canvasPoint;
	};

	const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): ScreenshotPoint => {
		const canvasPoint = devicePointFromEvent(event);
		const layout = layoutRef.current;
		if (layout) return canvasPointToImagePoint(canvasPoint.x, canvasPoint.y, layout);
		const inverse = inverseTiltRef.current;
		const point = {
			x: canvasPoint.x - paddingRef.current,
			y: canvasPoint.y - paddingRef.current,
		};
		return inverse ? applyHomography(inverse, point) : point;
	};

	/** Source pixels per screen pixel, so hit areas keep the same on screen size at any zoom. */
	const sourcePerScreenPixel = () => {
		const scale = displayScaleRef.current * (layoutRef.current?.placement.scale ?? 1);
		return scale > 0 ? 1 / scale : 1;
	};

	/** Resize handle of the selected region under the pointer (handles may sit just outside it). */
	const blurHandleFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const current = findTiledBlur(document.annotations, selectedBlurId);
		if (!current) return null;
		const point = pointFromEvent(event);
		const handle = hitTestBlurHandle(
			blurRegionOf(current),
			point,
			BLUR_HANDLE_HIT_PX * sourcePerScreenPixel(),
		);
		return handle ? { handle, point, annotation: current } : null;
	};

	/** Existing new-style region under the pointer, or null (also null outside a device screen). */
	const blurHitFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const layout = layoutRef.current;
		if (layout) {
			const at = devicePointFromEvent(event);
			if (
				at.x < layout.screenX ||
				at.x > layout.screenX + layout.screenWidth ||
				at.y < layout.screenY ||
				at.y > layout.screenY + layout.screenHeight
			)
				return null;
		}
		const point = pointFromEvent(event);
		const tolerance = BLUR_HIT_TOLERANCE_PX * sourcePerScreenPixel();
		const current = findTiledBlur(document.annotations, selectedBlurId);
		// A selected region keeps priority when regions overlap.
		if (current && hitTestBlurRegions([current], point, tolerance)) {
			return { id: current.id, point };
		}
		const id = hitTestBlurRegions(document.annotations, point, tolerance);
		return id ? { id, point } : null;
	};

	// Returns true when the press started a resize or a move of an existing blur region.
	const beginBlurEdit = (event: ReactPointerEvent<HTMLCanvasElement>): boolean => {
		const grabbed = blurHandleFromEvent(event);
		const hit = grabbed ? null : blurHitFromEvent(event);
		const target = grabbed
			? { annotation: grabbed.annotation, point: grabbed.point }
			: hit
				? { annotation: findTiledBlur(document.annotations, hit.id), point: hit.point }
				: null;
		if (!target?.annotation) {
			selectBlur(null);
			return false;
		}
		selectBlur(target.annotation.id);
		blurEditRef.current = {
			pointerId: event.pointerId,
			id: target.annotation.id,
			start: target.point,
			region: blurRegionOf(target.annotation),
			shape: target.annotation.shape,
			handle: grabbed?.handle,
		};
		dispatch({ type: "begin" });
		event.currentTarget.setPointerCapture(event.pointerId);
		return true;
	};

	const updateBlurEdit = (event: ReactPointerEvent<HTMLCanvasElement>, edit: BlurEditGesture) => {
		const image = imageRef.current;
		if (!image) return;
		const point = pointFromEvent(event);
		const deltaX = point.x - edit.start.x;
		const deltaY = point.y - edit.start.y;
		const region = edit.handle
			? resizeBlurRegion(
					edit.region,
					edit.handle,
					deltaX,
					deltaY,
					image.naturalWidth,
					image.naturalHeight,
					event.shiftKey && edit.shape === "ellipse",
				)
			: moveBlurRegion(edit.region, deltaX, deltaY, image.naturalWidth, image.naturalHeight);
		dispatch({ type: "preview", update: setBlurRegion(edit.id, region) });
	};

	const updateHoverCursor = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (tool !== "select" && tool !== "blur") {
			setHoverCursor("");
			return;
		}
		const grabbed = blurHandleFromEvent(event);
		setHoverCursor(
			grabbed ? cursorForBlurHandle(grabbed.handle) : blurHitFromEvent(event) ? "move" : "",
		);
	};

	const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (!imageReady || event.button !== 0) return;
		if ((tool === "select" || tool === "blur") && beginBlurEdit(event)) return;
		if (tool === "select") {
			const layout = layoutRef.current;
			if (!layout || !device) return;
			const start = devicePointFromEvent(event);
			if (
				start.x < layout.screenX ||
				start.x > layout.screenX + layout.screenWidth ||
				start.y < layout.screenY ||
				start.y > layout.screenY + layout.screenHeight
			)
				return;
			panGestureRef.current = { pointerId: event.pointerId, start, layout, device };
			dispatch({ type: "begin" });
			setIsPanning(true);
			event.currentTarget.setPointerCapture(event.pointerId);
			return;
		}
		const point = pointFromEvent(event);
		if (tool === "text") {
			const text = window.prompt(t("screenshot.textPrompt"))?.trim();
			if (text) {
				const annotation: ScreenshotAnnotation = {
					id: crypto.randomUUID(),
					type: "text",
					x: point.x,
					y: point.y,
					width: 0,
					height: 0,
					text,
					color,
				};
				dispatch({
					type: "commit",
					update: (current) => ({
						...current,
						annotations: [...current.annotations, annotation],
					}),
				});
			}
			return;
		}
		gestureRef.current = {
			pointerId: event.pointerId,
			type: tool,
			start: point,
			end: point,
			points: [point],
			color,
			blur: blurSettingsRef.current,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
		schedulePreview();
	};

	const updatePan = (event: ReactPointerEvent<HTMLCanvasElement>, gesture: PanGesture) => {
		const point = devicePointFromEvent(event);
		if (point.x === gesture.start.x && point.y === gesture.start.y && !gesture.moved) return;
		gesture.moved = true;
		const position = panScreenshotContent(
			gesture.layout,
			point.x - gesture.start.x,
			point.y - gesture.start.y,
		);
		if (point.x === gesture.start.x) position.panX = gesture.device.panX;
		if (point.y === gesture.start.y) position.panY = gesture.device.panY;
		dispatch({
			type: "preview",
			update: (current) => {
				const device = normalizeScreenshotDevice(current.frame.device);
				if (!device) return current;
				return {
					...current,
					frame: { ...current.frame, device: { ...device, ...position } },
				};
			},
		});
	};

	const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const edit = blurEditRef.current;
		if (edit?.pointerId === event.pointerId) {
			updateBlurEdit(event, edit);
			return;
		}
		if (!edit && !gestureRef.current && !panGestureRef.current) updateHoverCursor(event);
		const pan = panGestureRef.current;
		if (pan?.pointerId === event.pointerId) {
			updatePan(event, pan);
			return;
		}
		const gesture = gestureRef.current;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		const point = pointFromEvent(event);
		gesture.end = point;
		if (gesture.type === "pen" || gesture.type === "highlighter") {
			const previous = gesture.points[gesture.points.length - 1];
			if (Math.hypot(point.x - previous.x, point.y - previous.y) >= 0.5) {
				gesture.points.push(point);
			}
		}
		schedulePreview();
	};

	const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const edit = blurEditRef.current;
		if (edit?.pointerId === event.pointerId) {
			updateBlurEdit(event, edit);
			blurEditRef.current = null;
			dispatch({ type: "finish" });
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			return;
		}
		const pan = panGestureRef.current;
		if (pan?.pointerId === event.pointerId) {
			updatePan(event, pan);
			panGestureRef.current = null;
			setIsPanning(false);
			dispatch({ type: "finish" });
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			return;
		}
		const gesture = gestureRef.current;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		const end = pointFromEvent(event);
		gesture.end = end;
		if (gesture.type === "pen" || gesture.type === "highlighter") {
			const previous = gesture.points[gesture.points.length - 1];
			if (Math.hypot(end.x - previous.x, end.y - previous.y) >= 0.5) {
				gesture.points.push(end);
			}
		}
		const image = imageRef.current;
		const annotation = gestureAnnotation(
			gesture,
			crypto.randomUUID(),
			image ? { width: image.naturalWidth, height: image.naturalHeight } : undefined,
		);
		cancelDrawing();
		const isStroke = gesture.type === "pen" || gesture.type === "highlighter";
		const isArrow = gesture.type === "arrow";
		if (gesture.type === "blur") {
			// The annotation is already clamped and rounded; regions that vanish are dropped.
			if (!image || !normalizeBlurRegion(annotation, image.naturalWidth, image.naturalHeight))
				return;
		} else if (
			!isStroke &&
			!isArrow &&
			(Math.abs(annotation.width) < 2 || Math.abs(annotation.height) < 2)
		)
			return;
		if (isArrow && Math.hypot(annotation.width, annotation.height) < 2) return;
		dispatch({
			type: "commit",
			update: (current) => ({
				...current,
				annotations: [...current.annotations, annotation],
			}),
		});
	};

	const renderBytes = async () => {
		const image = imageRef.current;
		if (!image || !imageReady || image.naturalWidth === 0) {
			throw new Error("Screenshot is not ready");
		}
		let canvas = exportCanvasRef.current;
		if (!canvas) {
			canvas = globalThis.document.createElement("canvas");
			exportCanvasRef.current = canvas;
		}
		if (document.frame.background.kind === "image") {
			const src = document.frame.background.src;
			await loadScreenshotBackgroundImage(src, screenshotBackgroundLoadUrl(src, imagePath));
		}
		// Publication starts from the native composition, without an intermediate downsample.
		drawScreenshotDocument(
			canvas,
			image,
			document,
			document.export?.width === 1920 ? "publication" : "export",
		);
		releaseScreenshotScratchCanvases();
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/png"),
		);
		canvas.width = 0;
		canvas.height = 0;
		if (!blob) throw new Error("PNG export failed");
		const bytes = new Uint8Array(await blob.arrayBuffer());
		return document.export?.width === 1920 ? tauriApi.prepareScreenshotPng(bytes, 1920) : bytes;
	};
	// One full-quality render feeds the clipboard and the edited PNG on disk.
	const renderAndPersist = async (
		deliver: ((bytes: Uint8Array) => Promise<unknown>) | null,
		doneMessage: string,
	) => {
		if (busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		const rendered = document;
		try {
			const bytes = await renderBytes();
			if (deliver) await deliver(bytes);
			await tauriApi.saveScreenshotDocument(sidecarPath, rendered);
			await tauriApi.exportScreenshotPng(bytes, editedPath);
			lastSavedRef.current = rendered;
			setRenderedDocument(rendered);
			setMessage(doneMessage);
		} catch (error) {
			setMessage(String(error));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};
	// With a region selected the controls edit only that region, through the history so a slider
	// drag is one undo step. With nothing selected they set the defaults for new regions, which
	// persist as UI state and never enter the document or the undo history.
	const changeBlurSettings = (patch: Partial<BlurSettings>, mode: "preview" | "commit") => {
		if (selectedBlurId) {
			dispatch({ type: mode, update: updateBlurAnnotation(selectedBlurId, patch) });
			return;
		}
		const next = parseBlurSettings(JSON.stringify({ ...blurSettings, ...patch }));
		setBlurSettings(next);
		saveBlurSettings(next);
	};
	const shownBlur = blurControlSettings(selectedBlur, blurSettings);
	const save = () => renderAndPersist(null, t("screenshot.saved"));
	const saveRef = useRef(save);
	saveRef.current = save;
	const copy = () => renderAndPersist(tauriApi.copyScreenshotPng, t("screenshot.copied"));
	const dirty = imageReady && document !== renderedDocument;

	const activeToolLabel = t(`screenshot.tools.${tool}`);
	const toolButtonClass =
		"flex size-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400";
	const imageWidth = imageReady ? (imageRef.current?.naturalWidth ?? 0) : 0;
	const imageHeight = imageReady ? (imageRef.current?.naturalHeight ?? 0) : 0;
	const { x: tiltX, y: tiltY, z: tiltZ } = tilt;
	const warpSize = useMemo(() => {
		if (!imageWidth || !imageHeight) return null;
		if (!device) return { width: imageWidth, height: imageHeight };
		const layout = computeDeviceLayout(imageWidth, imageHeight, document.frame.padding, device);
		return { width: layout.deviceWidth, height: layout.deviceHeight };
	}, [imageWidth, imageHeight, device, document.frame.padding]);
	const tiltTransforms = useMemo(() => {
		const angles = { x: tiltX, y: tiltY, z: tiltZ };
		if (!warpSize || isFlatTilt(angles)) return null;
		const quad = tiltQuad(warpSize.width, warpSize.height, angles);
		const forward = homographyFromRect(warpSize.width, warpSize.height, quad);
		return { forward, inverse: invertHomography(forward) };
	}, [warpSize, tiltX, tiltY, tiltZ]);
	inverseTiltRef.current = tiltTransforms?.inverse ?? null;
	forwardTiltRef.current = tiltTransforms?.forward ?? null;
	selectionRef.current =
		selectedBlur && (tool === "select" || tool === "blur")
			? { region: blurRegionOf(selectedBlur), shape: selectedBlur.shape }
			: null;
	const size =
		imageReady && imageRef.current
			? canvasSizeForDocument(imageRef.current, document)
			: { width: 0, height: 0 };
	const exportSize = screenshotExportSize(size, document.export?.width);
	// Match the integer backing dimensions, even when device geometry is fractional.
	const canvasWidth = Math.trunc(size.width);
	const canvasHeight = Math.trunc(size.height);
	const {
		viewportRef,
		canvasContainerRef,
		viewMode,
		changeViewMode,
		displayScale,
		contentWidth,
		contentHeight,
	} = useScreenshotViewport(canvasWidth, canvasHeight, cancelDrawing);
	displayScaleRef.current = displayScale;

	// Selection outline and handles follow zoom, tool and document changes on the preview layer.
	// biome-ignore lint/correctness/useExhaustiveDependencies: these values are read from refs inside the paint.
	useEffect(() => {
		if (imageReady) schedulePreview();
	}, [imageReady, schedulePreview, document, selectedBlurId, tool, displayScale]);

	return (
		<main className="flex h-full flex-col bg-[hsl(var(--editor-bg))] text-foreground">
			<header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-white/10 bg-[hsl(var(--editor-header))] px-3">
				<div className="hidden shrink-0 pr-2 text-sm font-semibold lg:block">
					{t("screenshot.title")}
				</div>
				<div
					role="toolbar"
					aria-label={t("screenshot.toolsLabel")}
					className="flex min-w-0 items-center gap-1 overflow-x-auto py-1"
				>
					{TOOLS.map(({ id, icon: Icon }) => {
						const label = t(`screenshot.tools.${id}`);
						return (
							<button
								key={id}
								type="button"
								className={`${toolButtonClass} ${tool === id ? "bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/60" : "bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"}`}
								onClick={() => {
									cancelDrawing();
									setTool(id);
									if (id !== "select" && id !== "blur")
										setSelectedBlurState(null);
								}}
								aria-label={label}
								aria-pressed={tool === id}
								title={label}
							>
								<Icon size={19} weight={tool === id ? "bold" : "regular"} />
							</button>
						);
					})}
				</div>
				<div className="h-6 w-px shrink-0 bg-white/10" />
				<Popover open={colorOpen} onOpenChange={setColorOpen}>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={`${toolButtonClass} gap-1 bg-white/5 text-white/80 hover:bg-white/10`}
							aria-label={t("screenshot.annotationColor")}
							title={t("screenshot.annotationColor")}
						>
							<PaletteIcon size={17} />
							<span
								className="size-2.5 rounded-full ring-1 ring-white/30"
								style={{ backgroundColor: color }}
							/>
						</button>
					</PopoverTrigger>
					<PopoverContent
						align="start"
						className="w-60 border-white/15 bg-[hsl(var(--editor-header))] p-3 text-white shadow-xl"
					>
						<div className="mb-3 text-xs font-medium text-white/70">
							{t("screenshot.annotationColor")}
						</div>
						<div className="flex flex-wrap gap-2">
							{COLORS.map((value) => (
								<button
									key={value}
									type="button"
									className={`size-7 rounded-full ring-offset-2 ring-offset-[hsl(var(--editor-header))] focus-visible:outline-2 focus-visible:outline-blue-400 ${color === value ? "ring-2 ring-blue-400" : "ring-1 ring-white/25"}`}
									style={{ backgroundColor: value }}
									aria-label={value}
									aria-pressed={color === value}
									onClick={() => {
										setColor(value);
										setColorOpen(false);
									}}
								/>
							))}
						</div>
						<label className="mt-3 flex items-center justify-between text-xs text-white/70">
							{t("screenshot.customColor")}
							<input
								type="color"
								value={color}
								onChange={(event) => setColor(event.target.value)}
								aria-label={t("screenshot.customColor")}
								className="h-8 w-10 cursor-pointer rounded border border-white/20 bg-transparent"
							/>
						</label>
					</PopoverContent>
				</Popover>
				<div className="flex shrink-0 items-center gap-1">
					<button
						type="button"
						className={`${toolButtonClass} ${history.past.length === 0 && !history.transactionStart ? "text-white/30" : "text-white/75 hover:bg-white/10"}`}
						disabled={history.past.length === 0 && !history.transactionStart}
						onClick={() => {
							cancelDrawing();
							dispatch({ type: "undo" });
						}}
						aria-label={translate("common.actions.undo")}
						title={`${translate("common.actions.undo")} (Ctrl+Z)`}
					>
						<ArrowCounterClockwiseIcon size={18} />
					</button>
					<button
						type="button"
						className={`${toolButtonClass} ${history.future.length === 0 ? "text-white/30" : "text-white/75 hover:bg-white/10"}`}
						disabled={history.future.length === 0}
						onClick={() => {
							cancelDrawing();
							dispatch({ type: "redo" });
						}}
						aria-label={translate("common.actions.redo")}
						title={`${translate("common.actions.redo")} (Ctrl+Shift+Z)`}
					>
						<ArrowClockwiseIcon size={18} />
					</button>
				</div>
				<div className="ml-auto flex shrink-0 items-center gap-2">
					<select
						aria-label={t("screenshot.exportSize")}
						value={document.export?.width === 1920 ? "1920" : "original"}
						onChange={(event) => {
							cancelDrawing();
							const width = event.target.value === "1920" ? 1920 : null;
							dispatch({
								type: "commit",
								update: (current) => ({ ...current, export: { width } }),
							});
						}}
						className="rounded-md border border-foreground/15 bg-editor-bg px-2 py-1.5 text-xs text-foreground/85 [color-scheme:light] focus-visible:outline-2 focus-visible:outline-blue-400 dark:[color-scheme:dark]"
					>
						<option value="1920">{t("screenshot.exportPublication")}</option>
						<option value="original">{t("screenshot.exportOriginal")}</option>
					</select>
					<span className="text-xs text-foreground/55 tabular-nums">
						{exportSize.width} × {exportSize.height}
					</span>
					<button
						type="button"
						disabled={busy}
						onClick={() => void save()}
						className="relative rounded-md bg-white/10 px-3 py-1.5 text-xs text-white/85 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60"
						title={`${translate("common.actions.save")} (Ctrl+S)`}
					>
						{translate("common.actions.save")}
						{dirty && (
							<span
								aria-hidden="true"
								className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-blue-400"
							/>
						)}
					</button>
					<button
						type="button"
						disabled={busy}
						onClick={() => void copy()}
						className="rounded-md bg-blue-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60"
					>
						{t("screenshot.copy")}
					</button>
				</div>
			</header>
			<section ref={viewportRef} className="min-h-0 flex-1 overflow-auto">
				<div
					className="flex items-center justify-center"
					style={{ width: contentWidth, height: contentHeight }}
				>
					<div
						ref={canvasContainerRef}
						className="relative shrink-0"
						style={{
							width: canvasWidth * displayScale,
							height: canvasHeight * displayScale,
						}}
					>
						<canvas
							ref={canvasRef}
							className="absolute inset-0 h-full w-full rounded-xl"
						/>
						<canvas
							ref={previewRef}
							className={`absolute inset-0 h-full w-full touch-none ${tool === "select" && device ? (isPanning ? "cursor-grabbing" : "cursor-grab") : ""}`}
							onPointerDown={pointerDown}
							onPointerMove={pointerMove}
							onPointerUp={pointerUp}
							onPointerLeave={() => setHoverCursor("")}
							onPointerCancel={cancelDrawing}
							onLostPointerCapture={cancelDrawing}
							style={hoverCursor ? { cursor: hoverCursor } : undefined}
							aria-label={t("screenshot.canvasLabel")}
							title={
								tool === "select" && device
									? t("screenshot.repositionHint")
									: undefined
							}
						/>
					</div>
				</div>
			</section>
			{(tool === "blur" || selectedBlur) && (
				<div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-white/10 bg-[hsl(var(--editor-panel))] px-4 py-2 text-xs text-white/65">
					<label className="flex items-center gap-2">
						{t("screenshot.blurLevel")}
						<input
							type="range"
							min={BLUR_STRENGTH_MIN}
							max={BLUR_STRENGTH_MAX}
							step="1"
							value={shownBlur.strength}
							aria-label={t("screenshot.blurLevel")}
							onPointerDown={() => dispatch({ type: "begin" })}
							onChange={(event) =>
								changeBlurSettings(
									{ strength: Number(event.target.value) },
									"preview",
								)
							}
							onPointerUp={() => dispatch({ type: "finish" })}
							onPointerCancel={() => dispatch({ type: "finish" })}
							onBlur={() => dispatch({ type: "finish" })}
							onKeyUp={() => dispatch({ type: "finish" })}
							className="w-32 accent-blue-500"
						/>
						<span className="w-6 tabular-nums text-white/80">{shownBlur.strength}</span>
					</label>
					{(
						[
							["screenshot.blurMode", BLUR_MODES, shownBlur.mode, "mode"],
							["screenshot.blurShape", BLUR_SHAPES, shownBlur.shape, "shape"],
						] as const
					).map(([labelKey, options, current, field]) => (
						<div
							key={field}
							role="group"
							aria-label={t(labelKey)}
							className="flex shrink-0 items-center gap-1"
						>
							{options.map((option) => (
								<button
									key={option.id}
									type="button"
									aria-pressed={current === option.id}
									onClick={() =>
										changeBlurSettings({ [field]: option.id }, "commit")
									}
									className={`rounded-md px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${current === option.id ? "bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/60" : "bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"}`}
								>
									{t(option.labelKey)}
								</button>
							))}
						</div>
					))}
					<button
						type="button"
						onClick={addBlurRegion}
						disabled={!imageReady}
						className="rounded-md bg-white/5 px-2.5 py-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:opacity-40"
					>
						{t("screenshot.blurAddRegion")}
					</button>
					{shownBlur.strength < BLUR_LOW_STRENGTH_BELOW && (
						<span role="status" className="text-amber-300/90">
							{t("screenshot.blurLowLevelHint")}
						</span>
					)}
				</div>
			)}
			<div className="flex shrink-0 items-center gap-3 border-t border-white/10 bg-[hsl(var(--editor-panel))] px-4 py-2 text-xs text-white/65">
				<label className="flex items-center gap-2">
					{t("screenshot.background")}
					<input
						type="color"
						aria-label={t("screenshot.backgroundColor")}
						value={
							document.frame.background.kind === "solid"
								? document.frame.background.color
								: document.frame.background.kind === "gradient"
									? document.frame.background.from
									: "#202124"
						}
						onChange={(event) => {
							const nextColor = event.target.value;
							dispatch({
								type: "preview",
								update: (current) => ({
									...current,
									frame: {
										...current.frame,
										background: { kind: "solid", color: nextColor },
									},
								}),
							});
						}}
						onBlur={() => dispatch({ type: "finish" })}
						onKeyUp={() => dispatch({ type: "finish" })}
						className="h-7 w-9 cursor-pointer rounded border border-white/20 bg-transparent"
					/>
				</label>
				<GradientPicker background={document.frame.background} dispatch={dispatch} />
				<ImageBackgroundPicker
					background={document.frame.background}
					dispatch={dispatch}
					imagePath={imagePath}
					sidecarPath={sidecarPath}
				/>
				<label className="ml-2 flex items-center gap-2">
					{t("screenshot.device")}
					<select
						aria-label={t("screenshot.device")}
						className="rounded border border-white/20 bg-black/30 px-2 py-1 text-white"
						value={device?.model ?? "none"}
						disabled={openingRecapture}
						onChange={async (event) => {
							const value = event.target.value as "none" | ScreenshotDeviceModel;
							if (recapturePendingRef.current) return;
							cancelDrawing();
							const request = getWebRecaptureRequest(document, value);
							if (request) {
								recapturePendingRef.current = true;
								setOpeningRecapture(true);
								setMessage(t("webCapture.opening"));
								try {
									await tauriApi.openWebRecapture(request);
									setMessage(t("webCapture.recaptureHelp"));
								} catch (error) {
									setMessage(String(error));
								} finally {
									recapturePendingRef.current = false;
									setOpeningRecapture(false);
								}
								return;
							}
							if (value === "none") {
								dispatch({ type: "commit", update: withDevice(null) });
								return;
							}
							dispatch({
								type: "commit",
								update: withDevice({
									model: value,
									contentMode: "fill",
									panX: 0,
									panY: -1,
								}),
							});
						}}
					>
						{DEVICE_OPTIONS.map((option) => (
							<option key={option.id} value={option.id}>
								{t(option.labelKey)}
							</option>
						))}
					</select>
				</label>
				<label className="ml-2 flex items-center gap-2">
					{t("screenshot.padding")}
					<input
						type="range"
						min="0"
						max="160"
						value={document.frame.padding}
						aria-label={t("screenshot.padding")}
						onPointerDown={() => dispatch({ type: "begin" })}
						onChange={(event) => {
							const padding = Number(event.target.value);
							dispatch({
								type: "preview",
								update: (current) => ({
									...current,
									frame: { ...current.frame, padding },
								}),
							});
						}}
						onPointerUp={() => dispatch({ type: "finish" })}
						onPointerCancel={() => dispatch({ type: "finish" })}
						onBlur={() => dispatch({ type: "finish" })}
						onKeyUp={() => dispatch({ type: "finish" })}
						className="w-24 accent-blue-500"
					/>
				</label>
				<TiltPicker tilt={tilt} dispatch={dispatch} />
			</div>
			<footer className="flex min-h-10 shrink-0 items-center gap-3 border-t border-white/10 px-4 py-1 text-xs text-white/50">
				<span className="min-w-0 flex-1 truncate">
					<span role="status" aria-live="polite">
						{message}
					</span>
					{message && " · "}
					{tool === "select" && device
						? t("screenshot.repositionHint")
						: `${t("screenshot.tool")}: ${activeToolLabel}`}
				</span>
				<div
					role="group"
					aria-label={t("screenshot.viewLabel")}
					className="flex shrink-0 gap-1"
				>
					{(["fit", "native"] as const).map((mode) => (
						<button
							key={mode}
							type="button"
							aria-pressed={viewMode === mode}
							disabled={!imageReady}
							onClick={() => changeViewMode(mode)}
							title={t(
								mode === "fit"
									? "screenshot.viewFit"
									: "screenshot.viewNativeDescription",
							)}
							className={`rounded-md px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:opacity-40 ${viewMode === mode ? "bg-blue-500/20 text-blue-300 ring-1 ring-blue-400/60" : "bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"}`}
						>
							{t(mode === "fit" ? "screenshot.viewFit" : "screenshot.viewNative")}
						</button>
					))}
				</div>
			</footer>
			{imageUrl && (
				<img
					ref={imageRef}
					crossOrigin="anonymous"
					src={imageUrl}
					onLoad={(event) => {
						// Tiles of a previous capture must not outlive its pixels.
						releaseBlurTilesFor(event.currentTarget);
						setImageReady(true);
					}}
					onError={() => setMessage(t("screenshot.loadError"))}
					alt=""
					className="hidden"
				/>
			)}
		</main>
	);
}
