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
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { tauriApi } from "../../lib/tauriApi";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { GradientPicker } from "./GradientPicker";
import {
	drawScreenshotDocument,
	drawScreenshotDraft,
	exportScale,
	type ScreenshotPoint,
} from "./screenshotCanvas";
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
	{ id: "blur", icon: DropHalfIcon },
	{ id: "text", icon: TextTIcon },
] as const;

const AUTOSAVE_DELAY_MS = 600;

const COLORS = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#0a84ff", "#af52de", "#ffffff"];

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
	const sidecarPath = imagePath.replace(/\.png$/i, ".pico.json");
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
	const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
	const [message, setMessage] = useState("");
	const viewportRef = useRef<HTMLElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const upscaledRef = useRef<{ path: string; scale: number; bitmap: ImageBitmap } | null>(null);
	const previewRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const gestureRef = useRef<DrawingGesture | null>(null);
	const previewFrameRef = useRef<number | null>(null);
	const paddingRef = useRef(document.frame.padding);
	paddingRef.current = document.frame.padding;
	const tilt = normalizeTilt(document.frame.tilt);
	const tiltRef = useRef(tilt);
	tiltRef.current = tilt;
	const inverseTiltRef = useRef<Homography | null>(null);
	const lastSavedRef = useRef<ScreenshotDocument | null>(null);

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
		if (gesture && canvas?.hasPointerCapture(gesture.pointerId)) {
			canvas.releasePointerCapture(gesture.pointerId);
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
				lastSavedRef.current = loaded;
				dispatch({ type: "load", document: loaded });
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

	useEffect(() => {
		const base = canvasRef.current;
		const preview = previewRef.current;
		const image = imageRef.current;
		if (!imageReady || !base || !preview || !image || image.naturalWidth === 0) return;
		drawScreenshotDocument(base, image, document);
		if (preview.width !== base.width) preview.width = base.width;
		if (preview.height !== base.height) preview.height = base.height;
		if (gestureRef.current) schedulePreview();
	}, [document, imageReady, schedulePreview]);

	const editing = history.transactionStart !== null;
	useEffect(() => {
		if (!imageReady || editing || document === lastSavedRef.current) return;
		const timer = window.setTimeout(async () => {
			try {
				await tauriApi.saveScreenshotDocument(sidecarPath, document);
				await tauriApi.exportScreenshotPng(await renderBytesRef.current(), editedPath);
				lastSavedRef.current = document;
				setMessage(t("screenshot.saved"));
			} catch (error) {
				setMessage(String(error));
			}
		}, AUTOSAVE_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [document, imageReady, editing, sidecarPath, editedPath, t]);

	useEffect(() => {
		const viewport = viewportRef.current;
		if (!viewport) return;
		const observer = new ResizeObserver(() => {
			setViewportSize({
				width: Math.max(1, viewport.clientWidth - 64),
				height: Math.max(1, viewport.clientHeight - 64),
			});
		});
		observer.observe(viewport);
		return () => observer.disconnect();
	}, []);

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
			if (key === "z") {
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

	const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): ScreenshotPoint => {
		const canvas = event.currentTarget;
		const rect = canvas.getBoundingClientRect();
		const point = {
			x: ((event.clientX - rect.left) * canvas.width) / rect.width - paddingRef.current,
			y: ((event.clientY - rect.top) * canvas.height) / rect.height - paddingRef.current,
		};
		const inverse = inverseTiltRef.current;
		return inverse ? applyHomography(inverse, point) : point;
	};

	const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
		if (!imageReady || event.button !== 0 || tool === "select") return;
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

	const upscaledSource = async (scale: number) => {
		const cached = upscaledRef.current;
		if (cached?.path === imagePath && cached.scale === scale) return cached.bitmap;
		try {
			const bytes = await tauriApi.upscaleScreenshot(imagePath, scale);
			const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
			upscaledRef.current?.bitmap.close();
			upscaledRef.current = { path: imagePath, scale, bitmap };
			return bitmap;
		} catch {
			return undefined;
		}
	};

	const renderBytes = async () => {
		const image = imageRef.current;
		if (!image || !imageReady || image.naturalWidth === 0) {
			throw new Error("Screenshot is not ready");
		}
		const logicalW = image.naturalWidth + document.frame.padding * 2;
		const logicalH = image.naturalHeight + document.frame.padding * 2;
		const scale = exportScale(logicalW, logicalH);
		const source = scale > 1 ? await upscaledSource(scale) : undefined;
		let canvas = exportCanvasRef.current;
		if (!canvas) {
			canvas = globalThis.document.createElement("canvas");
			exportCanvasRef.current = canvas;
		}
		drawScreenshotDocument(canvas, image, document, scale, source);
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/png"),
		);
		if (!blob) throw new Error("PNG export failed");
		return new Uint8Array(await blob.arrayBuffer());
	};
	const renderBytesRef = useRef(renderBytes);
	renderBytesRef.current = renderBytes;

	const copy = async () => {
		try {
			await tauriApi.copyScreenshotPng(await renderBytes());
			setMessage(t("screenshot.copied"));
		} catch (error) {
			setMessage(String(error));
		}
	};
	const exportImage = async () => {
		try {
			await tauriApi.exportScreenshotPng(await renderBytes(), editedPath);
			setMessage(t("screenshot.exported"));
		} catch (error) {
			setMessage(String(error));
		}
	};

	const activeToolLabel = t(`screenshot.tools.${tool}`);
	const toolButtonClass =
		"flex size-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400";
	const imageWidth = imageReady ? (imageRef.current?.naturalWidth ?? 0) : 0;
	const imageHeight = imageReady ? (imageRef.current?.naturalHeight ?? 0) : 0;
	const { x: tiltX, y: tiltY, z: tiltZ } = tilt;
	inverseTiltRef.current = useMemo(() => {
		const angles = { x: tiltX, y: tiltY, z: tiltZ };
		if (!imageWidth || !imageHeight || isFlatTilt(angles)) return null;
		const quad = tiltQuad(imageWidth, imageHeight, angles);
		return invertHomography(homographyFromRect(imageWidth, imageHeight, quad));
	}, [imageWidth, imageHeight, tiltX, tiltY, tiltZ]);
	const canvasWidth = imageWidth + document.frame.padding * 2;
	const canvasHeight = imageHeight + document.frame.padding * 2;
	const displayScale =
		canvasWidth && canvasHeight
			? Math.min(1, viewportSize.width / canvasWidth, viewportSize.height / canvasHeight)
			: 0;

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
					<button
						type="button"
						onClick={() => void copy()}
						className="rounded-md bg-blue-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-400 focus-visible:outline-2 focus-visible:outline-blue-400"
					>
						{t("screenshot.copy")}
					</button>
					<button
						type="button"
						onClick={() => void exportImage()}
						className="rounded-md bg-white/10 px-3 py-1.5 text-xs text-white/85 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-blue-400"
					>
						{translate("common.actions.export")}
					</button>
				</div>
			</header>
			<section
				ref={viewportRef}
				className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-8"
			>
				<div
					className="relative shrink-0"
					style={{
						width: canvasWidth * displayScale,
						height: canvasHeight * displayScale,
					}}
				>
					<canvas ref={canvasRef} className="absolute inset-0 h-full w-full rounded-xl" />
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
			</section>
			<div className="flex shrink-0 items-center gap-3 border-t border-white/10 bg-[hsl(var(--editor-panel))] px-4 py-2 text-xs text-white/65">
				<label className="flex items-center gap-2">
					{t("screenshot.background")}
					<input
						type="color"
						aria-label={t("screenshot.backgroundColor")}
						value={
							document.frame.background.kind === "solid"
								? document.frame.background.color
								: document.frame.background.from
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
			<footer className="h-8 shrink-0 border-t border-white/10 px-4 py-2 text-xs text-white/50">
				{message || `${t("screenshot.tool")}: ${activeToolLabel}`}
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
