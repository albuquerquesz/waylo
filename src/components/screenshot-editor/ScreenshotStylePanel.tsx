import { open } from "@tauri-apps/plugin-dialog";
import { type Dispatch, useCallback, useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { type ScreenshotDocument, tauriApi } from "../../lib/tauriApi";
import { WALLPAPER_PATHS } from "../../lib/wallpapers";
import { BackgroundGallery } from "../backgrounds/BackgroundGallery";
import { BUILT_IN_GRADIENTS, gradientToCss } from "../backgrounds/gradients";
import {
	backgroundToValue,
	screenshotBackgroundLoadUrl,
	withBackground,
} from "./screenshotBackgrounds";
import type { ScreenshotHistoryAction } from "./screenshotHistory";
import { normalizeTilt } from "./screenshotPerspective";
import { TiltPicker } from "./TiltPicker";

const GRADIENTS = BUILT_IN_GRADIENTS.map(gradientToCss);
const FRAME_CONTROLS = [
	{ field: "padding", label: "screenshot.padding", max: 160 },
	{ field: "radius", label: "screenshot.corners", max: 64 },
	{ field: "shadow", label: "screenshot.shadow", max: 80 },
] as const;

/** Side panel with the background gallery and the frame controls. */
export function ScreenshotStylePanel({
	frame,
	dispatch,
	imagePath,
	sidecarPath,
}: {
	frame: ScreenshotDocument["frame"];
	dispatch: Dispatch<ScreenshotHistoryAction>;
	imagePath: string;
	sidecarPath: string;
}) {
	const t = useScopedT("editor");
	const tSettings = useScopedT("settings");
	const [addedImages, setAddedImages] = useState<string[]>([]);
	const [error, setError] = useState("");
	const value = backgroundToValue(frame.background);
	// The image of a reopened capture is offered again next to the ones added now.
	const isOwnImage = frame.background.kind === "image" && !WALLPAPER_PATHS.includes(value);
	const ownImages =
		isOwnImage && !addedImages.includes(value) ? [value, ...addedImages] : addedImages;

	const select = useCallback(
		(next: string) => dispatch({ type: "commit", update: withBackground(next) }),
		[dispatch],
	);
	const preview = useCallback(
		(next: string) => dispatch({ type: "preview", update: withBackground(next) }),
		[dispatch],
	);
	const finish = useCallback(() => dispatch({ type: "finish" }), [dispatch]);

	const addImage = async () => {
		setError("");
		try {
			const sourcePath = await open({
				multiple: false,
				filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "avif"] }],
			});
			if (!sourcePath) return;
			const src = await tauriApi.copyScreenshotBackground(sidecarPath, sourcePath);
			setAddedImages(() => [src, ...ownImages.filter((item) => item !== src)]);
			select(src);
		} catch {
			setError(tSettings("background.loadError"));
		}
	};

	return (
		<aside
			aria-label={t("screenshot.background")}
			className="flex max-h-[55%] shrink-0 flex-col gap-3 overflow-y-auto border-t border-foreground/10 bg-[hsl(var(--editor-panel))] p-3 text-foreground md:max-h-none md:w-80 md:border-l md:border-t-0"
		>
			{/* Narrow or short windows scroll the whole panel; the others keep the controls in view and
			    scroll only the list. */}
			<div className="flex shrink-0 flex-col [@media(min-width:768px)_and_(min-height:640px)]:min-h-0 [@media(min-width:768px)_and_(min-height:640px)]:flex-1">
				<BackgroundGallery
					value={value}
					onSelect={select}
					onPreview={preview}
					onPreviewEnd={finish}
					gradients={GRADIENTS}
					images={{ values: ownImages, onAdd: () => void addImage() }}
					resolveUrl={(src) => screenshotBackgroundLoadUrl(src, imagePath)}
					className="overflow-y-visible [@media(min-width:768px)_and_(min-height:640px)]:flex-auto [@media(min-width:768px)_and_(min-height:640px)]:overflow-y-auto"
				/>
			</div>
			{error && (
				<p role="alert" className="text-xs text-red-500">
					{error}
				</p>
			)}
			<div className="mt-auto flex shrink-0 flex-col gap-2.5 border-t border-foreground/10 pt-3 text-xs text-muted-foreground">
				{FRAME_CONTROLS.map(({ field, label, max }) => (
					<label
						key={field}
						className="grid grid-cols-[72px_1fr_32px] items-center gap-2"
					>
						<span className="truncate">{t(label)}</span>
						<input
							type="range"
							min="0"
							max={max}
							value={frame[field]}
							onPointerDown={() => dispatch({ type: "begin" })}
							onChange={(event) => {
								const next = Number(event.target.value);
								dispatch({
									type: "preview",
									update: (current) => ({
										...current,
										frame: { ...current.frame, [field]: next },
									}),
								});
							}}
							onPointerUp={finish}
							onPointerCancel={finish}
							onBlur={finish}
							onKeyUp={finish}
							className="w-full min-w-0 accent-[#2563EB]"
						/>
						<span className="text-right tabular-nums">{frame[field]}</span>
					</label>
				))}
				<TiltPicker tilt={normalizeTilt(frame.tilt)} dispatch={dispatch} />
			</div>
		</aside>
	);
}
