import { XIcon } from "@phosphor-icons/react";
import {
	createContext,
	type KeyboardEvent,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { cn } from "@/lib/utils";

const TileContext = createContext<{
	value: string;
	tabStop: string | undefined;
	onSelect: (value: string) => void;
	onFocusTile: (value: string) => void;
} | null>(null);

const MOVES: Record<string, (tiles: HTMLElement[], index: number) => HTMLElement | undefined> = {
	ArrowLeft: (tiles, index) => tiles[index - 1],
	ArrowRight: (tiles, index) => tiles[index + 1],
	Home: (tiles) => tiles[0],
	End: (tiles) => tiles[tiles.length - 1],
	ArrowUp: (tiles, index) => nearestInNextRow(tiles.slice(0, index).reverse(), tiles[index], -1),
	ArrowDown: (tiles, index) => nearestInNextRow(tiles.slice(index + 1), tiles[index], 1),
};

function nearestInNextRow(candidates: HTMLElement[], from: HTMLElement, direction: 1 | -1) {
	const origin = from.getBoundingClientRect();
	const boxes = candidates.map((tile) => ({ tile, box: tile.getBoundingClientRect() }));
	const row = boxes.find(({ box }) => (box.top - origin.top) * direction > 1)?.box.top;
	if (row === undefined) return undefined;
	return boxes
		.filter(({ box }) => Math.abs(box.top - row) <= 1)
		.sort((a, b) => Math.abs(a.box.left - origin.left) - Math.abs(b.box.left - origin.left))[0]
		?.tile;
}

/** Group of background tiles with a single tab stop; arrows, Home and End move the focus. */
export function TileGrid({
	value,
	values,
	onSelect,
	children,
}: {
	value: string;
	/** Every tile in display order; the first one is the tab stop when none is selected. */
	values: string[];
	onSelect: (value: string) => void;
	children: ReactNode;
}) {
	const [focused, setFocused] = useState<string | null>(null);
	const tabStop =
		[focused, value].find((item) => item !== null && values.includes(item)) ?? values[0];
	const context = useMemo(
		() => ({ value, tabStop, onSelect, onFocusTile: setFocused }),
		[value, tabStop, onSelect],
	);

	const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
		const move = MOVES[event.key];
		if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
		const tiles = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-tile]"));
		const index = tiles.indexOf(event.target as HTMLElement);
		if (index < 0) return;
		event.preventDefault();
		event.stopPropagation();
		move(tiles, index)?.focus();
	};

	return (
		<TileContext.Provider value={context}>
			<div
				// Wide lists, as in small windows, show two titled groups side by side.
				className="grid grid-cols-1 gap-3 [@container_(min-width:400px)]:grid-cols-2"
				onKeyDown={moveFocus}
			>
				{children}
			</div>
		</TileContext.Provider>
	);
}

export function TileGroup({
	title,
	columns = 4,
	children,
}: {
	title?: string;
	columns?: 2 | 4;
	children: ReactNode;
}) {
	return (
		// Selecting a tile makes WebKit redo every thumbnail of the list; this skips the groups out
		// of view. The padding keeps the selection ring inside the area the group may paint.
		<section
			className={cn(
				"-m-1 p-1 [contain-intrinsic-size:auto_4.5rem] [content-visibility:auto]",
				!title && "[@container_(min-width:400px)]:col-span-2",
			)}
		>
			{title && (
				<h4 className="mb-1.5 text-[11px] font-medium text-muted-foreground">{title}</h4>
			)}
			<div
				className={cn(
					"grid gap-2",
					columns === 2 ? "grid-cols-2" : "grid-cols-4",
					!title &&
						(columns === 2
							? "[@container_(min-width:400px)]:grid-cols-6"
							: "[@container_(min-width:400px)]:grid-cols-8"),
				)}
			>
				{children}
			</div>
		</section>
	);
}

export const tileFocusClass =
	"outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]";

export function Tile({
	value,
	label,
	description,
	onRemove,
	removeLabel,
	children,
}: {
	value: string;
	label: string;
	description?: string;
	onRemove?: () => void;
	removeLabel?: string;
	children: ReactNode;
}) {
	const grid = useContext(TileContext);
	if (!grid) throw new Error("Tile must be rendered inside TileGrid");
	const selected = grid.value === value;
	const button = useRef<HTMLButtonElement>(null);
	const selectedOnMount = useRef(selected);
	useEffect(() => {
		if (selectedOnMount.current) button.current?.scrollIntoView({ block: "nearest" });
	}, []);
	return (
		<div className="group relative">
			<button
				ref={button}
				type="button"
				data-tile=""
				aria-label={label}
				aria-pressed={selected}
				title={description ?? label}
				tabIndex={grid.tabStop === value ? 0 : -1}
				onFocus={() => grid.onFocusTile(value)}
				onClick={() => grid.onSelect(value)}
				className={cn(
					"relative block aspect-[1.6] w-full overflow-hidden rounded-md bg-foreground/[0.06]",
					tileFocusClass,
					selected
						? "ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[hsl(var(--editor-panel))]"
						: "ring-1 ring-foreground/10 hover:ring-foreground/40",
				)}
			>
				{children}
			</button>
			{onRemove && (
				<button
					type="button"
					aria-label={removeLabel}
					title={removeLabel}
					onClick={onRemove}
					className={cn(
						"absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-black/80 text-white opacity-0 ring-1 ring-white/30 focus-visible:opacity-100 group-hover:opacity-100",
						tileFocusClass,
					)}
				>
					<XIcon size={10} weight="bold" />
				</button>
			)}
		</div>
	);
}

/** Dashed tile that adds a new background to the group. */
export function AddTile({
	label,
	icon,
	onClick,
	className,
}: {
	label: string;
	icon: ReactNode;
	onClick: () => void;
	className?: string;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex min-h-12 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-foreground/25 px-2 text-[11px] text-muted-foreground hover:border-foreground/50 hover:text-foreground",
				tileFocusClass,
				className,
			)}
		>
			{icon}
			{label}
		</button>
	);
}
