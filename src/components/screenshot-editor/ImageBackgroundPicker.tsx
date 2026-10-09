import { ImageIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useRef, useState, type Dispatch } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { BUILT_IN_WALLPAPERS, isVideoWallpaperSource } from "../../lib/wallpapers";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { loadScreenshotBackgroundImage } from "./screenshotBackgrounds";
import type { ScreenshotHistoryAction } from "./screenshotHistory";

const wallpapers = BUILT_IN_WALLPAPERS.filter((item) => !isVideoWallpaperSource(item.publicPath));

export function ImageBackgroundPicker({
	background,
	dispatch,
}: {
	background: ScreenshotDocument["frame"]["background"];
	dispatch: Dispatch<ScreenshotHistoryAction>;
}) {
	const t = useScopedT("settings");
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState("");
	const [customImages, setCustomImages] = useState<string[]>([]);
	const active = background.kind === "image" ? background.src : null;
	const images =
		active?.startsWith("data:image") && !customImages.includes(active)
			? [active, ...customImages]
			: customImages;
	const apply = async (src: string) => {
		try {
			await loadScreenshotBackgroundImage(src);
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
			<img src={src} alt="" className="h-full w-full object-cover" />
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
				<input
					ref={input}
					type="file"
					accept="image/png,image/jpeg,image/webp,image/avif"
					className="hidden"
					onChange={(event) => {
						const file = event.target.files?.[0];
						event.target.value = "";
						if (!file) return;
						const reader = new FileReader();
						reader.onload = () => {
							const src = String(reader.result);
							void loadScreenshotBackgroundImage(src)
								.then(() => {
									setCustomImages((previous) =>
										previous.includes(src) ? previous : [...previous, src],
									);
									void apply(src);
								})
								.catch(() => setError(t("background.uploadError")));
						};
						reader.onerror = () => setError(t("background.uploadError"));
						reader.readAsDataURL(file);
					}}
				/>
				<button
					type="button"
					onClick={() => input.current?.click()}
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
