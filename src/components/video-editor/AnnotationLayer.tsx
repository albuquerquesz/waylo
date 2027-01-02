import type { Ref } from "react";
import { isAnnotationActive } from "@/lib/exporter/annotationRenderer";
import { AnnotationOverlay } from "./AnnotationOverlay";
import type { AnnotationArea } from "./coverArea";
import type { AnnotationRegion } from "./types";

/** While playing, the video can be ahead of the interface for as long as it takes to redraw. */
export const PLAYING_COVER_LEAD_MS = 250;

interface AnnotationLayerProps {
	annotations: AnnotationRegion[];
	selectedId: string | null | undefined;
	currentTimeMs: number;
	/** How long before their time covers show up, so that they are never late. */
	coverLeadMs?: number;
	/** The area of the video in the preview, before the camera moves. */
	recordingRect: { x: number; y: number; width: number; height: number };
	camera: { scale: number; x: number; y: number };
	/** Given when the owner moves the layer itself, in the same frame as the video. */
	layerRef?: Ref<HTMLDivElement>;
	onSelect?: (id: string) => void;
	onAreaChange?: (id: string, area: AnnotationArea) => void;
}

export function getCameraTransform({ scale, x, y }: AnnotationLayerProps["camera"]) {
	return `matrix(${scale}, 0, 0, ${scale}, ${x}, ${y})`;
}

/** The annotations over the preview, in the place and at the time of the exported file. */
export function AnnotationLayer({
	annotations,
	selectedId,
	currentTimeMs,
	coverLeadMs = 0,
	recordingRect,
	camera,
	layerRef,
	onSelect,
	onAreaChange,
}: AnnotationLayerProps) {
	const { x, y, width, height } = recordingRect;
	if (width <= 0 || height <= 0) return null;

	const isActive = (annotation: AnnotationRegion) =>
		isAnnotationActive(annotation, currentTimeMs) ||
		(annotation.type === "blur" &&
			annotation.startMs > currentTimeMs &&
			annotation.startMs <= currentTimeMs + coverLeadMs);
	const shown = annotations
		.filter((annotation) => annotation.id === selectedId || isActive(annotation))
		.sort((a, b) => a.zIndex - b.zIndex);

	const handleClick = (clickedId: string) => {
		const clickedIndex = shown.findIndex(({ id }) => id === clickedId);
		// Clicking again reaches the annotations below.
		const next = clickedId === selectedId ? shown[(clickedIndex + 1) % shown.length] : null;
		onSelect?.(next?.id ?? clickedId);
	};

	return (
		<div
			ref={layerRef}
			className="pointer-events-none absolute inset-0"
			style={{
				transform: layerRef ? undefined : getCameraTransform(camera),
				transformOrigin: "top left",
			}}
		>
			<div className="absolute" style={{ left: x, top: y, width, height }}>
				{shown.map((annotation) => (
					<AnnotationOverlay
						key={annotation.id}
						annotation={annotation}
						isActive={isActive(annotation)}
						isSelected={annotation.id === selectedId}
						containerWidth={width}
						containerHeight={height}
						recordingRect={{ x: 0, y: 0, width, height }}
						sceneTransform={{ scale: 1, x: 0, y: 0 }}
						interactionScale={camera.scale}
						onAreaChange={(id, area) => onAreaChange?.(id, area)}
						onClick={handleClick}
						zIndex={annotation.zIndex}
						isSelectedBoost={annotation.id === selectedId}
					/>
				))}
			</div>
		</div>
	);
}
