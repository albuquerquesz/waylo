import { ImageIcon, PlusIcon, VideoCameraIcon } from "@phosphor-icons/react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useScopedT } from "@/contexts/I18nContext";
import { getRenderableVideoUrl } from "@/lib/assetPath";
import { isCssGradient } from "@/lib/cssGradient";
import { cn } from "@/lib/utils";
import {
	BLEND_WALLPAPER_PATHS,
	DEFAULT_WALLPAPER_PATH,
	getWallpaperThumbnailPath,
	isVideoWallpaperSource,
	PHOTO_WALLPAPERS,
	photoPath,
	TEXTURE_FAMILIES,
	texturePath,
} from "@/lib/wallpapers";
import { BackdropImage, TILE_MAX_EDGE } from "./BackdropImage";
import {
	DEFAULT_GRADIENT,
	type Gradient,
	gradientToCss,
	loadCustomGradients,
	normalizeGradientAngle,
	parseGradient,
	saveCustomGradients,
} from "./gradients";
import { AddTile, Tile, TileGrid, TileGroup, tileFocusClass } from "./TileGrid";

type BackgroundTab = "textures" | "images" | "gradients" | "color" | "video";

/** Background of a capture or project nobody has styled yet. */
const UNTOUCHED_BACKGROUNDS = [DEFAULT_WALLPAPER_PATH, "#202124"];

const COLORS = [
	"#000000",
	"#202124",
	"#607D8B",
	"#FFFFFF",
	"#2563EB",
	"#0000FF",
	"#00BCD4",
	"#9B59B6",
	"#00FF00",
	"#8BC34A",
	"#FFD700",
	"#FFC107",
	"#FF6B00",
	"#FF5722",
	"#FF0000",
	"#E91E63",
	"#795548",
	"#F4F1EA",
];

const TEXTURES = TEXTURE_FAMILIES.flatMap(({ textures }) => textures.map(texturePath));
const PHOTOS = PHOTO_WALLPAPERS.map(({ id }) => photoPath(id));

function isColor(value: string) {
	return /^#(?:[0-9a-f]{3}){1,2}$/i.test(value);
}

function tabForBackground(value: string): BackgroundTab {
	if (isColor(value)) return "color";
	if (isCssGradient(value) || BLEND_WALLPAPER_PATHS.includes(value)) return "gradients";
	if (TEXTURES.includes(value)) return "textures";
	return isVideoWallpaperSource(value) ? "video" : "images";
}

/** Textures are the best starting point while the background is still the default one. */
function openingTab(value: string): BackgroundTab {
	return UNTOUCHED_BACKGROUNDS.includes(value.toLowerCase())
		? "textures"
		: tabForBackground(value);
}

/**
 * Keeps an input responsive while its changes reach the editor at most once per frame.
 * `finish` delivers a change that is still waiting before ending the interaction.
 */
function useLiveValue(value: string, onPreview: (value: string) => void, onPreviewEnd: () => void) {
	const [draft, setDraft] = useState<string | null>(null);
	useEffect(() => {
		if (draft === null) return;
		const frame = requestAnimationFrame(() => {
			onPreview(draft);
			setDraft(null);
		});
		return () => cancelAnimationFrame(frame);
	}, [draft, onPreview]);
	const finish = () => {
		if (draft !== null) {
			onPreview(draft);
			setDraft(null);
		}
		onPreviewEnd();
	};
	return { live: draft ?? value, setLive: setDraft, finish };
}

export type CustomBackgrounds = {
	values: string[];
	onAdd: () => void;
	onRemove?: (value: string) => void;
};

type SelectionProps = { value: string; onSelect: (value: string) => void };
type LiveProps = {
	value: string;
	/** Called repeatedly while a color or angle is being dragged. */
	onPreview: (value: string) => void;
	onPreviewEnd: () => void;
};

/** Background picker shared by the video and the screenshot editors. */
export function BackgroundGallery({
	value,
	onSelect,
	onPreview,
	onPreviewEnd,
	gradients,
	images,
	videos,
	resolveUrl,
	className,
}: SelectionProps &
	LiveProps & {
		/** CSS gradients of the catalog. */
		gradients: string[];
		images: CustomBackgrounds;
		videos?: CustomBackgrounds;
		/** Turns a stored value into a loadable URL. */
		resolveUrl?: (value: string) => string;
		/** Sizes the scrolling list. */
		className?: string;
	}) {
	const t = useScopedT("settings");
	const [tab, setTab] = useState(() => openingTab(value));
	// Follows changes made outside, such as undo; choices made here stay in the current tab.
	const ownValue = useRef(value);
	useEffect(() => {
		if (value === ownValue.current) return;
		ownValue.current = value;
		setTab(openingTab(value));
	}, [value]);
	const select = useCallback(
		(next: string) => {
			ownValue.current = next;
			onSelect(next);
		},
		[onSelect],
	);
	const preview = useCallback(
		(next: string) => {
			ownValue.current = next;
			onPreview(next);
		},
		[onPreview],
	);
	const selection = { value, onSelect: select };
	const live = { value, onPreview: preview, onPreviewEnd };

	const tabs: { id: BackgroundTab; content: ReactNode }[] = [
		{ id: "textures", content: <TexturesTab {...selection} /> },
		{
			id: "images",
			content: <ImagesTab {...selection} custom={images} resolveUrl={resolveUrl} />,
		},
		{ id: "gradients", content: <GradientsTab {...selection} catalog={gradients} /> },
		{ id: "color", content: <ColorTab {...selection} {...live} /> },
	];
	if (videos) tabs.push({ id: "video", content: <VideosTab {...selection} custom={videos} /> });

	return (
		<Tabs
			value={tab}
			onValueChange={(next) => setTab(next as BackgroundTab)}
			className="flex min-h-0 flex-col"
		>
			<TabsList
				aria-label={t("background.title")}
				className="flex h-8 w-full shrink-0 gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
			>
				{tabs.map(({ id }) => (
					<TabsTrigger
						key={id}
						value={id}
						className={cn(
							"h-full min-w-0 flex-auto rounded-md px-1.5 py-0 text-[11px] data-[state=active]:bg-foreground/10 data-[state=active]:shadow-none",
							tileFocusClass,
						)}
					>
						<span className="truncate leading-4">{t(`background.tabs.${id}`)}</span>
					</TabsTrigger>
				))}
			</TabsList>
			{tabs.map(({ id, content }) => (
				<TabsContent
					key={id}
					value={id}
					tabIndex={-1}
					className={cn(
						"custom-scrollbar -mx-1 mt-2 min-h-0 overflow-y-auto overscroll-contain px-1 py-1 [container-type:inline-size]",
						className,
					)}
				>
					{content}
				</TabsContent>
			))}
			{tab === "gradients" && <GradientEditor {...live} />}
		</Tabs>
	);
}

function WallpaperThumbnail({ path }: { path: string }) {
	return (
		<img
			src={getWallpaperThumbnailPath(path) ?? path}
			alt=""
			loading="lazy"
			decoding="async"
			draggable={false}
			className="size-full object-cover"
		/>
	);
}

function TexturesTab(selection: SelectionProps) {
	const t = useScopedT("settings");
	return (
		<TileGrid {...selection} values={TEXTURES}>
			{TEXTURE_FAMILIES.map(({ id, textures }) => {
				const family = t(`background.textures.${id}`);
				return (
					<TileGroup key={id} title={family}>
						{textures.map((texture, index) => (
							<Tile
								key={texture}
								value={texturePath(texture)}
								label={`${family} ${index + 1}`}
							>
								<WallpaperThumbnail path={texturePath(texture)} />
							</Tile>
						))}
					</TileGroup>
				);
			})}
		</TileGrid>
	);
}

function ImagesTab({
	custom,
	resolveUrl,
	...selection
}: SelectionProps & { custom: CustomBackgrounds; resolveUrl?: (value: string) => string }) {
	const t = useScopedT("settings");
	const hasOwn = custom.values.length > 0;
	// Takes a whole row in narrow lists and a cell of the first group in wide ones.
	const addOwn = (
		<AddTile
			icon={<ImageIcon size={14} className="shrink-0" />}
			label={t("background.useOwnImage")}
			onClick={custom.onAdd}
			className={cn(
				"col-span-full",
				hasOwn
					? "[@container_(min-width:400px)]:col-span-2"
					: "[@container_(min-width:400px)]:col-span-1 [@container_(min-width:400px)]:aspect-[1.6] [@container_(min-width:400px)]:min-h-0",
			)}
		/>
	);
	return (
		<TileGrid {...selection} values={[...custom.values, ...PHOTOS]}>
			{hasOwn && (
				<TileGroup title={t("background.myImages")}>
					{addOwn}
					{custom.values.map((image, index) => (
						<Tile
							key={image}
							value={image}
							label={`${t("background.image")} ${index + 1}`}
							onRemove={custom.onRemove && (() => custom.onRemove?.(image))}
							removeLabel={t("background.removeImage")}
						>
							<BackdropImage
								url={resolveUrl?.(image) ?? image}
								maxEdge={TILE_MAX_EDGE}
							/>
						</Tile>
					))}
				</TileGroup>
			)}
			<TileGroup columns={2}>
				{!hasOwn && addOwn}
				{PHOTO_WALLPAPERS.map(({ id, credit, showCredit }) => {
					const name = t(`background.photos.${id}`);
					return (
						<div key={id}>
							<Tile
								value={photoPath(id)}
								label={name}
								description={`${name} · ${credit}`}
							>
								<WallpaperThumbnail path={photoPath(id)} />
							</Tile>
							<p
								aria-hidden="true"
								className="mt-1 truncate text-[11px] text-muted-foreground"
							>
								{name}
							</p>
							{showCredit && (
								<p className="text-[11px] leading-snug text-muted-foreground">
									{credit}
								</p>
							)}
						</div>
					);
				})}
			</TileGroup>
		</TileGrid>
	);
}

function GradientsTab({ catalog, ...selection }: SelectionProps & { catalog: string[] }) {
	const t = useScopedT("settings");
	const [saved, setSaved] = useState(loadCustomGradients);
	const { value, onSelect } = selection;
	const editable = parseGradient(value);
	const isSaved = saved.some((gradient) => gradientToCss(gradient) === value);
	const save = (gradient: Gradient) =>
		setSaved(saveCustomGradients([...saved, { id: crypto.randomUUID(), ...gradient }]));

	return (
		<TileGrid
			{...selection}
			values={[...saved.map(gradientToCss), ...BLEND_WALLPAPER_PATHS, ...catalog]}
		>
			<TileGroup title={t("background.gradientMine")}>
				{saved.map((gradient, index) => (
					<Tile
						key={gradient.id}
						value={gradientToCss(gradient)}
						label={gradient.name ?? `${t("background.gradient")} ${index + 1}`}
						onRemove={() =>
							setSaved(
								saveCustomGradients(saved.filter(({ id }) => id !== gradient.id)),
							)
						}
						removeLabel={t("background.removeGradient")}
					>
						<CssSwatch background={gradientToCss(gradient)} />
					</Tile>
				))}
				<div className={saved.length % 4 === 3 ? undefined : "col-span-2"}>
					{editable && !isSaved ? (
						<AddTile
							icon={<PlusIcon size={12} />}
							label={t("background.saveGradient")}
							onClick={() => save(editable)}
						/>
					) : (
						<AddTile
							icon={<PlusIcon size={12} />}
							label={t("background.createGradient")}
							onClick={() => onSelect(gradientToCss(DEFAULT_GRADIENT))}
						/>
					)}
				</div>
			</TileGroup>
			<TileGroup title={t("background.gradientCatalog")}>
				{BLEND_WALLPAPER_PATHS.map((path, index) => (
					<Tile key={path} value={path} label={`Waylo ${index + 1}`}>
						<WallpaperThumbnail path={path} />
					</Tile>
				))}
				{catalog.map((gradient, index) => (
					<Tile
						key={gradient}
						value={gradient}
						label={`${t("background.gradient")} ${index + 1}`}
					>
						<CssSwatch background={gradient} />
					</Tile>
				))}
			</TileGroup>
		</TileGrid>
	);
}

function CssSwatch({ background }: { background: string }) {
	return <span className="block size-full" style={{ background }} />;
}

const colorInputClass = cn(
	"h-8 w-full cursor-pointer rounded-md border border-foreground/15 bg-transparent p-0.5",
	tileFocusClass,
);

/** Adjusts the selected gradient when it has just two colors. */
function GradientEditor({ value, onPreview, onPreviewEnd }: LiveProps) {
	const t = useScopedT("settings");
	const id = useId();
	const { live, setLive, finish } = useLiveValue(value, onPreview, onPreviewEnd);
	const gradient = parseGradient(live);
	if (!gradient) return null;
	const update = (patch: Partial<Gradient>) => setLive(gradientToCss({ ...gradient, ...patch }));

	return (
		<div className="mt-2 flex flex-col gap-2 text-[11px] text-muted-foreground">
			<div className="grid grid-cols-2 gap-2">
				{(["from", "to"] as const).map((end) => (
					<label key={end} className="flex items-center gap-2">
						{t(end === "from" ? "background.gradientFrom" : "background.gradientTo")}
						<input
							type="color"
							value={gradient[end]}
							onChange={(event) => update({ [end]: event.target.value })}
							onBlur={finish}
							className={colorInputClass}
						/>
					</label>
				))}
			</div>
			<div className="flex items-center gap-2">
				<label htmlFor={id}>{t("background.gradientAngle")}</label>
				<input
					id={id}
					type="range"
					min="0"
					max="359"
					value={gradient.angle}
					onChange={(event) =>
						update({ angle: normalizeGradientAngle(Number(event.target.value)) })
					}
					onPointerUp={finish}
					onPointerCancel={finish}
					onKeyUp={finish}
					onBlur={finish}
					className={cn("min-w-0 flex-1 accent-[#2563EB]", tileFocusClass)}
				/>
				<output htmlFor={id} className="w-9 text-right tabular-nums">
					{gradient.angle}°
				</output>
			</div>
		</div>
	);
}

function ColorTab({ value, onSelect, onPreview, onPreviewEnd }: SelectionProps & LiveProps) {
	const t = useScopedT("settings");
	const { live, setLive, finish } = useLiveValue(value, onPreview, onPreviewEnd);
	const selected = COLORS.find((color) => color.toLowerCase() === value.toLowerCase()) ?? value;
	return (
		<div className="flex flex-col gap-3">
			<TileGrid value={selected} values={COLORS} onSelect={onSelect}>
				<TileGroup>
					{COLORS.map((color) => (
						<Tile key={color} value={color} label={color}>
							<CssSwatch background={color} />
						</Tile>
					))}
				</TileGroup>
			</TileGrid>
			<label className="flex flex-col gap-1.5 text-[11px] text-muted-foreground">
				{t("background.customColor")}
				<input
					type="color"
					value={isColor(live) ? live : "#2563eb"}
					onChange={(event) => setLive(event.target.value)}
					onBlur={finish}
					onKeyUp={finish}
					className={colorInputClass}
				/>
			</label>
		</div>
	);
}

function VideosTab({ custom, ...selection }: SelectionProps & { custom: CustomBackgrounds }) {
	const t = useScopedT("settings");
	return (
		<div className="flex flex-col gap-3">
			<AddTile
				icon={<VideoCameraIcon size={14} />}
				label={t("background.useOwnVideo")}
				onClick={custom.onAdd}
			/>
			<TileGrid {...selection} values={custom.values}>
				<TileGroup columns={2}>
					{custom.values.map((video) => (
						<Tile
							key={video}
							value={video}
							label={video.split(/[\\/]/).pop() ?? video}
							onRemove={custom.onRemove && (() => custom.onRemove?.(video))}
							removeLabel={t("background.removeVideo")}
						>
							<VideoThumbnail src={video} />
						</Tile>
					))}
				</TileGroup>
			</TileGrid>
		</div>
	);
}

function VideoThumbnail({ src }: { src: string }) {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		let active = true;
		void getRenderableVideoUrl(src)
			.catch(() => src)
			.then((resolved) => {
				if (active) setUrl(resolved);
			});
		return () => {
			active = false;
		};
	}, [src]);
	if (!url) return null;
	return (
		<video
			src={url}
			muted
			playsInline
			preload="metadata"
			draggable={false}
			className="size-full object-cover"
			onMouseEnter={(event) => event.currentTarget.play().catch(() => undefined)}
			onMouseLeave={(event) => {
				event.currentTarget.pause();
				event.currentTarget.currentTime = 0;
			}}
		/>
	);
}
