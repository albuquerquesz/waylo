import { ImageIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { open } from "@tauri-apps/plugin-dialog";
import { useState, type Dispatch } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { tauriApi, type ScreenshotDocument } from "../../lib/tauriApi";
import { BUILT_IN_WALLPAPERS, isVideoWallpaperSource } from "../../lib/wallpapers";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import {
	loadScreenshotBackgroundImage,
	screenshotBackgroundLoadUrl,
} from "./screenshotBackgrounds";
import type { ScreenshotHistoryAction } from "./screenshotHistory";

const wallpapers = BUILT_IN_WALLPAPERS.filter((item) => !isVideoWallpaperSource(item.publicPath));

// Tiles show pre-scaled thumbnails (scripts/build-wallpaper-thumbs.sh); decoding the
// full-size wallpapers just for 40px previews stalls the popover.
function tilePreviewUrl(src: string, imagePath: string) {
	if (src.startsWith("/wallpapers/") && !src.includes("/thumbs/")) {
		return src.replace(/^\/wallpapers\/(.+)\.[^.]+$/, "/wallpapers/thumbs/$1.webp");
	}
	return screenshotBackgroundLoadUrl(src, imagePath);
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
	const apply = async (src: string) => {
		try {
			await loadScreenshotBackgroundImage(src, screenshotBackgroundLoadUrl(src, imagePath));
			dispatch({
				type: "commit",
				update: (current) => ({
					...current,
					frame: { ...current.frame, background: { kind: "image", src } },
				}),
			});
			setError("");
		} catch {
			setError(t("background.uploadError"));
		}
	};
	const tile = (src: string, label: string) => (
		<button
			key={src}
			type="button"
			aria-label={label}
			title={label}
			className={`h-10 overflow-hidden rounded ring-1 focus-visible:outline-2 focus-visible:outline-blue-400 ${active === src ? "ring-blue-400 ring-2" : "ring-white/20 hover:ring-white/50"}`}
			onClick={() => void apply(src)}
		>
			<img
				src={tilePreviewUrl(src, imagePath)}
				alt=""
				loading="lazy"
				decoding="async"
				className="h-full w-full object-cover"
			/>
		</button>
	);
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
									filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "avif"] }],
								});
								if (!sourcePath || Array.isArray(sourcePath)) return;
								const src = await tauriApi.copyScreenshotBackground(
									sidecarPath,
									sourcePath,
								);
								setCustomImages((items) => [src, ...items.filter((item) => item !== src)]);
								await apply(src);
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
