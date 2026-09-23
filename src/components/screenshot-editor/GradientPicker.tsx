import { PlusIcon, XIcon } from "@phosphor-icons/react";
import type { Dispatch } from "react";
import { useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import {
	BUILT_IN_GRADIENTS,
	DEFAULT_GRADIENT,
	gradientToCss,
	loadCustomGradients,
	normalizeGradientAngle,
	type ScreenshotGradient,
	sameGradient,
	saveCustomGradients,
} from "./screenshotGradients";
import type { ScreenshotHistoryAction } from "./screenshotHistory";

type Background = ScreenshotDocument["frame"]["background"];
type GradientValue = Pick<ScreenshotGradient, "from" | "to" | "angle">;

function withGradient(value: GradientValue) {
	return (current: ScreenshotDocument): ScreenshotDocument => ({
		...current,
		frame: {
			...current.frame,
			background: { kind: "gradient", from: value.from, to: value.to, angle: value.angle },
		},
	});
}

export function GradientPicker({
	background,
	dispatch,
}: {
	background: Background;
	dispatch: Dispatch<ScreenshotHistoryAction>;
}) {
	const t = useScopedT("editor");
	const [open, setOpen] = useState(false);
	const [customGradients, setCustomGradients] = useState(loadCustomGradients);
	const active = background.kind === "gradient" ? background : null;
	const draft: GradientValue = active ?? DEFAULT_GRADIENT;
	const alreadySaved = customGradients.some((gradient) => sameGradient(gradient, draft));

	const apply = (value: GradientValue) =>
		dispatch({ type: "commit", update: withGradient(value) });
	const preview = (value: GradientValue) =>
		dispatch({ type: "preview", update: withGradient(value) });
	const finish = () => dispatch({ type: "finish" });

	const saveDraft = () => {
		if (alreadySaved) return;
		if (!active) apply(draft);
		setCustomGradients(
			saveCustomGradients([...customGradients, { id: crypto.randomUUID(), ...draft }]),
		);
	};
	const removeGradient = (id: string) =>
		setCustomGradients(saveCustomGradients(customGradients.filter((item) => item.id !== id)));

	const swatchClass = (gradient: GradientValue) =>
		`size-8 rounded-md ring-offset-2 ring-offset-[hsl(var(--editor-header))] focus-visible:outline-2 focus-visible:outline-blue-400 ${active && sameGradient(active, gradient) ? "ring-2 ring-blue-400" : "ring-1 ring-white/20 hover:ring-white/50"}`;
	const sectionTitle = "mb-2 text-[11px] font-medium uppercase tracking-wide text-white/50";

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
					className={`flex items-center gap-2 rounded px-2 py-1 hover:bg-white/15 ${active ? "bg-white/15 text-white" : "bg-white/10 text-white/80"}`}
					aria-label={t("screenshot.gradient")}
				>
					<span
						className="size-4 rounded ring-1 ring-white/30"
						style={{ backgroundImage: gradientToCss(draft) }}
					/>
					{t("screenshot.gradient")}
				</button>
			</PopoverTrigger>
			<PopoverContent
				side="top"
				align="start"
				className="w-72 border-white/15 bg-[hsl(var(--editor-header))] p-3 text-white shadow-xl"
			>
				<div className={sectionTitle}>{t("screenshot.gradientCatalog")}</div>
				<div className="grid grid-cols-6 gap-2">
					{BUILT_IN_GRADIENTS.map((gradient) => (
						<button
							key={gradient.id}
							type="button"
							className={swatchClass(gradient)}
							style={{ backgroundImage: gradientToCss(gradient) }}
							aria-label={gradient.name}
							title={gradient.name}
							onClick={() => apply(gradient)}
						/>
					))}
				</div>

				{customGradients.length > 0 && (
					<>
						<div className={`${sectionTitle} mt-3`}>{t("screenshot.gradientMine")}</div>
						<div className="grid grid-cols-6 gap-2">
							{customGradients.map((gradient) => (
								<div key={gradient.id} className="group relative">
									<button
										type="button"
										className={swatchClass(gradient)}
										style={{ backgroundImage: gradientToCss(gradient) }}
										aria-label={gradientToCss(gradient)}
										onClick={() => apply(gradient)}
									/>
									<button
										type="button"
										className="absolute -top-1.5 -right-1.5 hidden size-4 items-center justify-center rounded-full bg-black/80 text-white ring-1 ring-white/30 group-hover:flex focus-visible:flex"
										aria-label={t("screenshot.removeGradient")}
										title={t("screenshot.removeGradient")}
										onClick={() => removeGradient(gradient.id)}
									>
										<XIcon size={9} weight="bold" />
									</button>
								</div>
							))}
						</div>
					</>
				)}

				<div className={`${sectionTitle} mt-3`}>{t("screenshot.gradientCustom")}</div>
				<div
					className="mb-3 h-12 rounded-md ring-1 ring-white/15"
					style={{ backgroundImage: gradientToCss(draft) }}
				/>
				<div className="flex items-center gap-3 text-xs text-white/70">
					<label className="flex items-center gap-1.5">
						{t("screenshot.gradientFrom")}
						<input
							type="color"
							value={draft.from}
							aria-label={t("screenshot.gradientFrom")}
							onChange={(event) => preview({ ...draft, from: event.target.value })}
							onBlur={finish}
							className="h-7 w-9 cursor-pointer rounded border border-white/20 bg-transparent"
						/>
					</label>
					<label className="flex items-center gap-1.5">
						{t("screenshot.gradientTo")}
						<input
							type="color"
							value={draft.to}
							aria-label={t("screenshot.gradientTo")}
							onChange={(event) => preview({ ...draft, to: event.target.value })}
							onBlur={finish}
							className="h-7 w-9 cursor-pointer rounded border border-white/20 bg-transparent"
						/>
					</label>
				</div>
				<label className="mt-3 flex items-center gap-2 text-xs text-white/70">
					{t("screenshot.gradientAngle")}
					<input
						type="range"
						min="0"
						max="359"
						value={draft.angle}
						aria-label={t("screenshot.gradientAngle")}
						onPointerDown={() => dispatch({ type: "begin" })}
						onChange={(event) =>
							preview({
								...draft,
								angle: normalizeGradientAngle(Number(event.target.value)),
							})
						}
						onPointerUp={finish}
						onPointerCancel={finish}
						onBlur={finish}
						onKeyUp={finish}
						className="min-w-0 flex-1 accent-blue-500"
					/>
					<span className="w-9 text-right tabular-nums">{draft.angle}°</span>
				</label>
				<button
					type="button"
					disabled={alreadySaved}
					onClick={saveDraft}
					className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md bg-blue-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-400 disabled:bg-white/10 disabled:text-white/40 focus-visible:outline-2 focus-visible:outline-blue-400"
				>
					<PlusIcon size={13} weight="bold" />
					{t("screenshot.saveGradient")}
				</button>
			</PopoverContent>
		</Popover>
	);
}
