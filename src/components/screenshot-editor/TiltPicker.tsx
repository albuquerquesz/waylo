import { CubeIcon } from "@phosphor-icons/react";
import type { Dispatch } from "react";
import { useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import type { ScreenshotHistoryAction } from "./screenshotHistory";
import {
	FLAT_TILT,
	isFlatTilt,
	type ScreenshotTilt,
	sameTilt,
	TILT_LIMIT,
	TILT_PRESETS,
	tiltToCss,
} from "./screenshotPerspective";

const AXES = ["x", "y", "z"] as const;
const AXIS_LABEL_KEYS = {
	x: "screenshot.tiltRotateX",
	y: "screenshot.tiltRotateY",
	z: "screenshot.tiltRotateZ",
} as const;
const PRESET_LABEL_KEYS = {
	front: "screenshot.tiltFront",
	left: "screenshot.tiltLeft",
	right: "screenshot.tiltRight",
	top: "screenshot.tiltTop",
	bottom: "screenshot.tiltBottom",
	isometric: "screenshot.tiltIsometric",
} as const;

function withTilt(tilt: ScreenshotTilt) {
	return (current: ScreenshotDocument): ScreenshotDocument => ({
		...current,
		frame: { ...current.frame, tilt },
	});
}

function TiltPreview({ tilt }: { tilt: ScreenshotTilt }) {
	return (
		<span className="flex size-full items-center justify-center [perspective:90px]">
			<span
				className="h-5 w-7 rounded-[3px] shadow-md"
				style={{
					transform: tiltToCss(tilt),
					backgroundImage:
						"linear-gradient(135deg, hsl(var(--foreground) / .9), hsl(var(--foreground) / .4))",
				}}
			/>
		</span>
	);
}

export function TiltPicker({
	tilt,
	dispatch,
}: {
	tilt: ScreenshotTilt;
	dispatch: Dispatch<ScreenshotHistoryAction>;
}) {
	const t = useScopedT("editor");
	const [open, setOpen] = useState(false);
	const finish = () => dispatch({ type: "finish" });

	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				if (!next) finish();
				setOpen(next);
			}}
		>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={`flex w-full items-center justify-center gap-2 rounded px-2 py-1 hover:bg-foreground/15 ${isFlatTilt(tilt) ? "bg-foreground/10 text-foreground/80" : "bg-foreground/15 text-foreground"}`}
					aria-label={t("screenshot.tilt")}
				>
					<CubeIcon size={14} />
					{t("screenshot.tilt")}
				</button>
			</PopoverTrigger>
			<PopoverContent
				side="left"
				align="start"
				className="w-72 border-foreground/15 bg-[hsl(var(--editor-header))] p-3 text-foreground shadow-xl"
			>
				<div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-foreground/50">
					{t("screenshot.tiltPresets")}
				</div>
				<div className="grid grid-cols-3 gap-2">
					{TILT_PRESETS.map((preset) => {
						const label = t(PRESET_LABEL_KEYS[preset.id]);
						const active = sameTilt(tilt, preset.tilt);
						return (
							<button
								key={preset.id}
								type="button"
								className={`flex flex-col items-center gap-1 rounded-md p-1.5 text-[11px] focus-visible:outline-2 focus-visible:outline-blue-400 ${active ? "bg-blue-500/20 text-blue-700 dark:text-blue-200 ring-1 ring-blue-400/60" : "bg-foreground/5 text-foreground/70 hover:bg-foreground/10"}`}
								aria-pressed={active}
								onClick={() =>
									dispatch({ type: "commit", update: withTilt(preset.tilt) })
								}
							>
								<span className="h-9 w-full">
									<TiltPreview tilt={preset.tilt} />
								</span>
								{label}
							</button>
						);
					})}
				</div>

				<div className="mt-3 flex flex-col gap-2">
					{AXES.map((axis) => (
						<label
							key={axis}
							className="flex items-center gap-2 text-xs text-foreground/70"
						>
							<span className="w-4">{t(AXIS_LABEL_KEYS[axis])}</span>
							<input
								type="range"
								min={-TILT_LIMIT}
								max={TILT_LIMIT}
								value={tilt[axis]}
								aria-label={t(AXIS_LABEL_KEYS[axis])}
								onPointerDown={() => dispatch({ type: "begin" })}
								onChange={(event) =>
									dispatch({
										type: "preview",
										update: withTilt({
											...tilt,
											[axis]: Number(event.target.value),
										}),
									})
								}
								onPointerUp={finish}
								onPointerCancel={finish}
								onBlur={finish}
								onKeyUp={finish}
								className="min-w-0 flex-1 accent-blue-500"
							/>
							<span className="w-9 text-right tabular-nums">{tilt[axis]}°</span>
						</label>
					))}
				</div>
				<button
					type="button"
					disabled={isFlatTilt(tilt)}
					onClick={() => dispatch({ type: "commit", update: withTilt(FLAT_TILT) })}
					className="mt-3 w-full rounded-md bg-foreground/10 px-3 py-1.5 text-xs text-foreground/85 hover:bg-foreground/15 disabled:text-foreground/35 focus-visible:outline-2 focus-visible:outline-blue-400"
				>
					{t("screenshot.tiltReset")}
				</button>
			</PopoverContent>
		</Popover>
	);
}
