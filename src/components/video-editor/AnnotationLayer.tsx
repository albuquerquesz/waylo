import { isAnnotationActive } from "@/lib/exporter/annotationRenderer";
import { AnnotationOverlay } from "./AnnotationOverlay";
import type { AnnotationArea } from "./coverArea";
import type { AnnotationRegion } from "./types";

interface AnnotationLayerProps {
	annotations: AnnotationRegion[];
	selectedId: string | null | undefined;
	currentTimeMs: number;
	/** The area of the video in the preview, before the camera moves. */
	recordingRect: { x: number; y: number; width: number; height: number };
	camera: { scale: number; x: number; y: number };
	onSelect?: (id: string) => void;
	onAreaChange?: (id: string, area: AnnotationArea) => void;
}

/** The annotations over the preview, in the place and at the time of the exported file. */
export function AnnotationLayer({
	annotations,
	selectedId,
	currentTimeMs,
	recordingRect,
	camera,
	onSelect,
	onAreaChange,
}: AnnotationLayerProps) {
	const { x, y, width, height } = recordingRect;
	if (width <= 0 || height <= 0) return null;

	const shown = annotations
		.filter(
			(annotation) =>
				annotation.id === selectedId || isAnnotationActive(annotation, currentTimeMs),
		)
		.sort((a, b) => a.zIndex - b.zIndex);

	const handleClick = (clickedId: string) => {
		const clickedIndex = shown.findIndex(({ id }) => id === clickedId);
		// Clicking again reaches the annotations below.
		const next = clickedId === selectedId ? shown[(clickedIndex + 1) % shown.length] : null;
		onSelect?.(next?.id ?? clickedId);
	};

	return (
		<div
			className="pointer-events-none absolute inset-0"
			style={{
				transform: `matrix(${camera.scale}, 0, 0, ${camera.scale}, ${camera.x}, ${camera.y})`,
				transformOrigin: "top left",
			}}
		>
			<div className="absolute" style={{ left: x, top: y, width, height }}>
				{shown.map((annotation) => (
					<AnnotationOverlay
						key={annotation.id}
						annotation={annotation}
						isActive={isAnnotationActive(annotation, currentTimeMs)}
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
