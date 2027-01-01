import { ImageIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { open } from "@tauri-apps/plugin-dialog";
import { type Dispatch, useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { type ScreenshotDocument, tauriApi } from "../../lib/tauriApi";
import {
	BUILT_IN_WALLPAPERS,
	getWallpaperThumbnailPath,
	isVideoWallpaperSource,
} from "../../lib/wallpapers";
import { BackdropImage, TILE_MAX_EDGE } from "../backgrounds/BackdropImage";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { screenshotBackgroundLoadUrl } from "./screenshotBackgrounds";
import type { ScreenshotHistoryAction } from "./screenshotHistory";

const wallpapers = BUILT_IN_WALLPAPERS.filter((item) => !isVideoWallpaperSource(item.publicPath));

function withImageBackground(src: string) {
	return (current: ScreenshotDocument): ScreenshotDocument => ({
		...current,
		frame: { ...current.frame, background: { kind: "image", src } },
	});
}

export function ImageBackgroundPicker({
	background,
	dispatch,
	imagePath,
	sidecarPath,
}: {
	background: ScreenshotDocument["frame"]["background"];
	dispatch: Dispatch<ScreenshotHistoryAction>;
	imagePath: string;
	sidecarPath: string;
}) {
	const t = useScopedT("settings");
	const [error, setError] = useState("");
	const [customImages, setCustomImages] = useState<string[]>([]);
	const active = background.kind === "image" ? background.src : null;
	const images =
		active?.startsWith("data:image") && !customImages.includes(active)
			? [active, ...customImages]
			: customImages;
	// Applied right away: waiting for the image here would let it replace a newer choice.
	const apply = (src: string) => {
		dispatch({ type: "commit", update: withImageBackground(src) });
		setError("");
	};
	const tile = (src: string, label: string) => {
		const thumbnail = getWallpaperThumbnailPath(src);
		return (
			<button
				key={src}
				type="button"
				aria-label={label}
				title={label}
				className={`relative h-10 overflow-hidden rounded ring-1 focus-visible:outline-2 focus-visible:outline-blue-400 ${active === src ? "ring-blue-400 ring-2" : "ring-white/20 hover:ring-white/50"}`}
				onClick={() => apply(src)}
			>
				{thumbnail ? (
					<img
						src={thumbnail}
						alt=""
						loading="lazy"
						decoding="async"
						className="h-full w-full object-cover"
					/>
				) : (
					<BackdropImage
						url={screenshotBackgroundLoadUrl(src, imagePath)}
						maxEdge={TILE_MAX_EDGE}
					/>
				)}
			</button>
		);
	};
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={`flex items-center gap-2 rounded px-2 py-1 hover:bg-white/15 ${active ? "bg-white/15 text-white" : "bg-white/10 text-white/80"}`}
				>
					<ImageIcon size={16} />
					{t("background.image")}
				</button>
			</PopoverTrigger>
			<PopoverContent
				side="top"
				align="start"
				className="w-72 border-white/15 bg-[hsl(var(--editor-header))] p-3 text-white shadow-xl"
			>
				<button
					type="button"
					onClick={() => {
						void (async () => {
							try {
								const sourcePath = await open({
									multiple: false,
									filters: [
										{
											name: "Images",
											extensions: ["png", "jpg", "jpeg", "webp", "avif"],
										},
									],
								});
								if (!sourcePath || Array.isArray(sourcePath)) return;
								const src = await tauriApi.copyScreenshotBackground(
									sidecarPath,
									sourcePath,
								);
								setCustomImages((items) => [
									src,
									...items.filter((item) => item !== src),
								]);
								apply(src);
							} catch {
								setError(t("background.uploadError"));
							}
						})();
					}}
					className="mb-3 flex w-full items-center justify-center gap-2 rounded bg-white/10 px-2 py-1.5 text-xs hover:bg-white/15"
				>
					<UploadSimpleIcon size={14} />
					{t("background.uploadCustom")}
				</button>
				<div className="grid grid-cols-4 gap-2">
					{images.map((src) => tile(src, t("background.image")))}
					{wallpapers.map((item) => tile(item.publicPath, item.label))}
				</div>
				{error && (
					<p role="alert" className="mt-2 text-xs text-red-400">
						{error}
					</p>
				)}
			</PopoverContent>
		</Popover>
	);
}
