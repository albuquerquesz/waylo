import {
	ArrowClockwiseIcon,
	ArrowCounterClockwiseIcon,
	ArrowUpRightIcon,
	CircleIcon,
	CursorIcon,
	EyeSlashIcon,
	HighlighterIcon,
	PaletteIcon,
	PencilSimpleIcon,
	RectangleIcon,
	TextTIcon,
} from "@phosphor-icons/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useI18n, useScopedT } from "../../contexts/I18nContext";
import {
	getRuntimeErrorMessage,
	getSaveFailure,
	type SaveFailure,
} from "../../lib/runtime/runtimeErrors";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { tauriApi } from "../../lib/tauriApi";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { ScreenshotBackdrop } from "./ScreenshotBackdrop";
import { ScreenshotStylePanel } from "./ScreenshotStylePanel";
import {
	loadScreenshotBackgroundImage,
	migrateScreenshotBackground,
	screenshotBackgroundLoadUrl,
} from "./screenshotBackgrounds";
import {
	canvasSizeForDocument,
	drawScreenshotDraft,
	drawScreenshotExport,
	drawScreenshotPreview,
	getScreenshotPadding,
	releaseScreenshotScratchCanvases,
	type ScreenshotPoint,
} from "./screenshotCanvas";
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
import { useCoveredCopies } from "./useCoveredCopies";
import { useScreenshotViewport } from "./useScreenshotViewport";

type Tool = "select" | "rectangle" | "ellipse" | "arrow" | "pen" | "highlighter" | "blur" | "text";
type DrawingTool = Exclude<Tool, "select" | "text">;
type DrawingGesture = {
	pointerId: number;
	type: DrawingTool;
	start: ScreenshotPoint;
	end: ScreenshotPoint;
	points: ScreenshotPoint[];
	color: string;
};

const TOOLS = [
	{ id: "select", icon: CursorIcon },
	{ id: "rectangle", icon: RectangleIcon },
	{ id: "ellipse", icon: CircleIcon },
	{ id: "arrow", icon: ArrowUpRightIcon },
	{ id: "pen", icon: PencilSimpleIcon },
	{ id: "highlighter", icon: HighlighterIcon },
	{ id: "blur", icon: EyeSlashIcon },
	{ id: "text", icon: TextTIcon },
] as const;

// The JSON sidecar always autosaves. The full-quality PNG is written by Save and Copy, and by
// useCoveredCopies when something is covered.
const AUTOSAVE_DELAY_MS = 600;

const COLORS = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#0a84ff", "#af52de", "#ffffff"];

/** Sidecars written by older builds may carry a device frame that no longer exists. */
function withoutLegacyDevice(document: ScreenshotDocument): ScreenshotDocument {
	if (!document.frame.device) return document;
	return { ...document, frame: { ...document.frame, device: null } };
}

const defaultDocument = (imagePath: string): ScreenshotDocument => ({
	version: 1,
	source: { path: imagePath, width: 1, height: 1 },
	frame: { padding: 48, radius: 18, shadow: 24, background: { kind: "solid", color: "#202124" } },
	annotations: [],
});

function gestureAnnotation(gesture: DrawingGesture, id: string): ScreenshotAnnotation {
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
	const [imageUrl, setImageUrl] = useState("");
	const [imageReady, setImageReady] = useState(false);
	const [message, setMessage] = useState("");
	const [saveFailure, setSaveFailure] = useState<SaveFailure | null>(null);
	const [saveEpoch, setSaveEpoch] = useState(0);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const previewRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const gestureRef = useRef<DrawingGesture | null>(null);
	const previewFrameRef = useRef<number | null>(null);
	const paddingRef = useRef(getScreenshotPadding(document));
	paddingRef.current = getScreenshotPadding(document);
	const tilt = normalizeTilt(document.frame.tilt);
	const tiltRef = useRef(tilt);
	tiltRef.current = tilt;
	const inverseTiltRef = useRef<Homography | null>(null);
	const lastSavedRef = useRef<ScreenshotDocument | null>(null);
	const [renderedDocument, setRenderedDocument] = useState<ScreenshotDocument | null>(null);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const clearPreview = useCallback(() => {
		if (previewFrameRef.current !== null) {
			window.cancelAnimationFrame(previewFrameRef.current);
			previewFrameRef.current = null;
		}
		const canvas = previewRef.current;
		const image = imageRef.current;
		if (canvas && image)
			drawScreenshotDraft(canvas, null, image, paddingRef.current, tiltRef.current);
	}, []);

	const cancelDrawing = useCallback(() => {
		const gesture = gestureRef.current;
		gestureRef.current = null;
		const canvas = previewRef.current;
		const pointerId = gesture?.pointerId;
		if (pointerId !== undefined && canvas?.hasPointerCapture(pointerId)) {
			canvas.releasePointerCapture(pointerId);
		}
		clearPreview();
	}, [clearPreview]);

	const schedulePreview = useCallback(() => {
		if (previewFrameRef.current !== null) return;
		previewFrameRef.current = window.requestAnimationFrame(() => {
			previewFrameRef.current = null;
			const canvas = previewRef.current;
			const image = imageRef.current;
			if (!canvas || !image) return;
			const gesture = gestureRef.current;
			drawScreenshotDraft(
				canvas,
				gesture ? gestureAnnotation(gesture, "preview") : null,
				image,
				paddingRef.current,
				tiltRef.current,
			);
		});
	}, []);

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
				const normalized = migrateScreenshotBackground(withoutLegacyDevice(loaded));
				const isWeb = loaded.capture?.kind === "web";
				// Opening an older capture never rewrites its file; the next edit does.
				lastSavedRef.current = isWeb ? null : normalized;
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

	const { annotations } = document;
	const { padding, radius, shadow, tilt: frameTilt, background } = document.frame;
	// The background lives in its own layer, so changing it never redraws the capture.
	useEffect(() => {
		const base = canvasRef.current;
		const preview = previewRef.current;
		const image = imageRef.current;
		if (!imageReady || !base || !preview || !image || image.naturalWidth === 0) return;
		// Coalesce bursts of slider and color-input previews into one redraw per frame.
		const frame = window.requestAnimationFrame(() => {
			drawScreenshotPreview(base, image, {
				annotations,
				frame: { padding, radius, shadow, tilt: frameTilt },
			});
			if (preview.width !== base.width) preview.width = base.width;
			if (preview.height !== base.height) preview.height = base.height;
			if (gestureRef.current) schedulePreview();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [annotations, padding, radius, shadow, frameTilt, imageReady, schedulePreview]);

	const editing = history.transactionStart !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: saveEpoch rechecks the saved-document ref after a stale asynchronous write.
	useEffect(() => {
		if (!imageReady || editing || document === lastSavedRef.current) return;
		let cancelled = false;
		const timer = window.setTimeout(async () => {
			try {
				await tauriApi.saveScreenshotDocument(sidecarPath, document);
				lastSavedRef.current = document;
				setSaveFailure(null);
				// A newer edit or undo arrived while writing; save its state next.
				if (cancelled) setSaveEpoch((value) => value + 1);
			} catch (error) {
				if (!cancelled) setSaveFailure(getSaveFailure(error));
			}
		}, AUTOSAVE_DELAY_MS);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [document, imageReady, editing, sidecarPath, saveEpoch]);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && gestureRef.current) {
				event.preventDefault();
				cancelDrawing();
				return;
			}
			if (isEditableTarget(event.target) || event.altKey) return;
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
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [cancelDrawing]);

	const canvasPointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		const canvas = event.currentTarget;
		const rect = canvas.getBoundingClientRect();
		return {
			x: ((event.clientX - rect.left) * canvas.width) / rect.width,
			y: ((event.clientY - rect.top) * canvas.height) / rect.height,
		};
	};

	const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): ScreenshotPoint => {
		const canvasPoint = canvasPointFromEvent(event);
		const inverse = inverseTiltRef.current;
		const point = {
			x: canvasPoint.x - paddingRef.current,
			y: canvasPoint.y - paddingRef.current,
		};
		return inverse ? applyHomography(inverse, point) : point;
	};

	const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (!imageReady || event.button !== 0) return;
		if (tool === "select") return;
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
		};
		event.currentTarget.setPointerCapture(event.pointerId);
		schedulePreview();
	};

	const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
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
		const annotation = gestureAnnotation(gesture, crypto.randomUUID());
		cancelDrawing();
		const isStroke = gesture.type === "pen" || gesture.type === "highlighter";
		const isArrow = gesture.type === "arrow";
		if (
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

	const renderBytes = async (document: ScreenshotDocument) => {
		const image = imageRef.current;
		if (!image || !imageReady || image.naturalWidth === 0) {
			throw new Error("Screenshot is not ready");
		}
		let canvas = exportCanvasRef.current;
		if (!canvas) {
			canvas = globalThis.document.createElement("canvas");
			exportCanvasRef.current = canvas;
		}
		const { background } = document.frame;
		const backgroundImage =
			background.kind === "image"
				? await loadScreenshotBackgroundImage(
						screenshotBackgroundLoadUrl(background.src, imagePath),
					)
				: undefined;
		// Publication starts from the native composition, without an intermediate downsample.
		drawScreenshotExport(
			canvas,
			image,
			document,
			document.export?.width === 1920 ? "publication" : "original",
			backgroundImage,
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
	const exportEdited = async (bytes: Uint8Array, rendered: ScreenshotDocument) => {
		await tauriApi.exportScreenshotPng(bytes, editedPath);
		setRenderedDocument(rendered);
	};
	const covered = useCoveredCopies({
		document,
		renderedDocument,
		ready: imageReady && !editing,
		drawing: () => gestureRef.current !== null,
		cover: async (rendered) => {
			const bytes = await renderBytes(rendered);
			// One failing must not leave the other uncovered.
			const [file, clipboard] = await Promise.allSettled([
				exportEdited(bytes, rendered),
				tauriApi.replaceCopiedScreenshotPng(bytes, imagePath),
			]);
			return {
				file: file.status === "rejected" ? getSaveFailure(file.reason) : null,
				clipboardFailed: clipboard.status === "rejected" || clipboard.value === "failed",
			};
		},
		saveDocument: async (rendered) => {
			try {
				await tauriApi.saveScreenshotDocument(sidecarPath, rendered);
				lastSavedRef.current = rendered;
				setSaveFailure(null);
			} catch (error) {
				setSaveFailure(getSaveFailure(error));
				throw error;
			}
		},
	});
	// One full-quality render feeds the clipboard and the edited PNG on disk.
	const renderAndPersist = async (copying: boolean) => {
		if (busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		const rendered = document;
		const persist = async () => {
			const bytes = await renderBytes(rendered);
			if (copying) {
				try {
					await tauriApi.copyScreenshotPng(bytes, imagePath);
				} catch {
					setMessage(t("screenshot.copyError"));
					return;
				}
				covered.clipboardReplaced();
			}
			try {
				await tauriApi.saveScreenshotDocument(sidecarPath, rendered);
				lastSavedRef.current = rendered;
				await exportEdited(bytes, rendered);
			} catch (error) {
				setMessage("");
				setSaveFailure(getSaveFailure(error));
				return;
			}
			setSaveFailure(null);
			setMessage(t(copying ? "screenshot.copied" : "screenshot.saved"));
		};
		try {
			await covered.enqueue(persist);
		} catch (error) {
			setMessage(getRuntimeErrorMessage(error));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};
	const save = () => renderAndPersist(false);
	const saveRef = useRef(save);
	saveRef.current = save;
	const copy = () => renderAndPersist(true);
	const writeFailure = saveFailure ?? covered.fileFailure;
	const warnings = [
		saveFailure && translate("settings.saveError.notSaved"),
		covered.fileFailure && t("screenshot.fileUncovered"),
		writeFailure && translate(`settings.saveError.${writeFailure}`),
		covered.clipboardFailed && t("screenshot.clipboardUncovered"),
	].filter(Boolean);
	const dirty = imageReady && document !== renderedDocument;

	const showBackgroundError = useCallback(
		() => setMessage(translate("settings.background.loadError")),
		[translate],
	);
	const activeToolLabel = t(`screenshot.tools.${tool}`);
	const toolButtonClass =
		"flex size-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400";
	const imageWidth = imageReady ? (imageRef.current?.naturalWidth ?? 0) : 0;
	const imageHeight = imageReady ? (imageRef.current?.naturalHeight ?? 0) : 0;
	const { x: tiltX, y: tiltY, z: tiltZ } = tilt;
	const warpSize = useMemo(() => {
		if (!imageWidth || !imageHeight) return null;
		return { width: imageWidth, height: imageHeight };
	}, [imageWidth, imageHeight]);
	inverseTiltRef.current = useMemo(() => {
		const angles = { x: tiltX, y: tiltY, z: tiltZ };
		if (!warpSize || isFlatTilt(angles)) return null;
		const quad = tiltQuad(warpSize.width, warpSize.height, angles);
		return invertHomography(homographyFromRect(warpSize.width, warpSize.height, quad));
	}, [warpSize, tiltX, tiltY, tiltZ]);
	const size =
		imageReady && imageRef.current
			? canvasSizeForDocument(imageRef.current, document)
			: { width: 0, height: 0 };
	const exportSize = screenshotExportSize(size, document.export?.width);
	// Match the integer backing dimensions.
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

	return (
		<main className="flex h-full flex-col bg-[hsl(var(--editor-bg))] text-foreground">
			<header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-foreground/10 bg-[hsl(var(--editor-header))] px-3">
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
								className={`${toolButtonClass} ${tool === id ? "bg-blue-500/20 text-blue-600 dark:text-blue-300 ring-1 ring-blue-400/60" : "bg-foreground/5 text-foreground/70 hover:bg-foreground/10 hover:text-foreground"}`}
								onClick={() => {
									cancelDrawing();
									setTool(id);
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
				<div className="h-6 w-px shrink-0 bg-foreground/10" />
				<Popover open={colorOpen} onOpenChange={setColorOpen}>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={`${toolButtonClass} gap-1 bg-foreground/5 text-foreground/80 hover:bg-foreground/10`}
							aria-label={t("screenshot.annotationColor")}
							title={t("screenshot.annotationColor")}
						>
							<PaletteIcon size={17} />
							<span
								className="size-2.5 rounded-full ring-1 ring-foreground/30"
								style={{ backgroundColor: color }}
							/>
						</button>
					</PopoverTrigger>
					<PopoverContent
						align="start"
						className="w-60 border-foreground/15 bg-[hsl(var(--editor-header))] p-3 text-foreground shadow-xl"
					>
						<div className="mb-3 text-xs font-medium text-foreground/70">
							{t("screenshot.annotationColor")}
						</div>
						<div className="flex flex-wrap gap-2">
							{COLORS.map((value) => (
								<button
									key={value}
									type="button"
									className={`size-7 rounded-full ring-offset-2 ring-offset-[hsl(var(--editor-header))] focus-visible:outline-2 focus-visible:outline-blue-400 ${color === value ? "ring-2 ring-blue-400" : "ring-1 ring-foreground/25"}`}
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
						<label className="mt-3 flex items-center justify-between text-xs text-foreground/70">
							{t("screenshot.customColor")}
							<input
								type="color"
								value={color}
								onChange={(event) => setColor(event.target.value)}
								aria-label={t("screenshot.customColor")}
								className="h-8 w-10 cursor-pointer rounded border border-foreground/20 bg-transparent"
							/>
						</label>
					</PopoverContent>
				</Popover>
				<div className="flex shrink-0 items-center gap-1">
					<button
						type="button"
						className={`${toolButtonClass} ${history.past.length === 0 && !history.transactionStart ? "text-foreground/30" : "text-foreground/75 hover:bg-foreground/10"}`}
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
						className={`${toolButtonClass} ${history.future.length === 0 ? "text-foreground/30" : "text-foreground/75 hover:bg-foreground/10"}`}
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
						className="relative rounded-md bg-foreground/10 px-3 py-1.5 text-xs text-foreground/85 hover:bg-foreground/15 focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60"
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
			<div className="flex min-h-0 flex-1 flex-col md:flex-row">
				<section ref={viewportRef} className="min-h-0 min-w-0 flex-1 overflow-auto">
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
							<ScreenshotBackdrop
								background={background}
								imagePath={imagePath}
								onError={showBackgroundError}
							/>
							<canvas
								ref={canvasRef}
								className="absolute inset-0 h-full w-full rounded-xl"
							/>
							<canvas
								ref={previewRef}
								className="absolute inset-0 h-full w-full touch-none"
								onPointerDown={pointerDown}
								onPointerMove={pointerMove}
								onPointerUp={pointerUp}
								onPointerCancel={cancelDrawing}
								onLostPointerCapture={cancelDrawing}
								aria-label={t("screenshot.canvasLabel")}
							/>
						</div>
					</div>
				</section>
				<ScreenshotStylePanel
					frame={document.frame}
					dispatch={dispatch}
					imagePath={imagePath}
					sidecarPath={sidecarPath}
				/>
			</div>
			{warnings.length > 0 && (
				<p
					role="alert"
					className="shrink-0 border-t border-foreground/10 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300"
				>
					{warnings.join(" ")}
				</p>
			)}
			<footer className="flex min-h-10 shrink-0 items-center gap-3 border-t border-foreground/10 px-4 py-1 text-xs text-foreground/50">
				<div className="min-w-0 flex-1">
					<p className="truncate">
						{covered.closing ? (
							<span role="status">{t("screenshot.closing")}</span>
						) : (
							<>
								{message && `${message} · `}
								{`${t("screenshot.tool")}: ${activeToolLabel}`}
							</>
						)}
					</p>
					{covered.active && <p>{t("screenshot.originalKept")}</p>}
				</div>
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
							className={`rounded-md px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:opacity-40 ${viewMode === mode ? "bg-blue-500/20 text-blue-600 dark:text-blue-300 ring-1 ring-blue-400/60" : "bg-foreground/5 text-foreground/70 hover:bg-foreground/10 hover:text-foreground"}`}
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
					onLoad={() => setImageReady(true)}
					onError={() => setMessage(t("screenshot.loadError"))}
					alt=""
					className="hidden"
				/>
			)}
		</main>
	);
}
