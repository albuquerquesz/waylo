import { loadAppSetting, saveAppSetting } from "../../lib/appSettings";

export type SavedGradient = {
	id: string;
	name?: string;
	from: string;
	to: string;
	angle: number;
};

export const CUSTOM_GRADIENTS_KEY = "waylo.screenshot.customGradients";

export const BUILT_IN_GRADIENTS: SavedGradient[] = [
	{ id: "ocean", name: "Ocean", from: "#2563eb", to: "#9333ea", angle: 135 },
	{ id: "sunset", name: "Sunset", from: "#fd8152", to: "#f9ca56", angle: 112 },
	{ id: "mint", name: "Mint", from: "#d4fc79", to: "#96e6a1", angle: 120 },
	{ id: "peach", name: "Peach", from: "#ff9a9e", to: "#fad0c4", angle: 45 },
	{ id: "lavender", name: "Lavender", from: "#a18cd1", to: "#fbc2eb", angle: 0 },
	{ id: "aqua", name: "Aqua", from: "#84fab0", to: "#8fd3f4", angle: 120 },
	{ id: "dusk", name: "Dusk", from: "#fbc8b4", to: "#2447b1", angle: 135 },
	{ id: "neon", name: "Neon", from: "#f635a6", to: "#36d860", angle: 110 },
	{ id: "ember", name: "Ember", from: "#ec0101", to: "#5044a9", angle: 315 },
	{ id: "deep-sea", name: "Deep sea", from: "#0f0202", to: "#24a3be", angle: 110 },
	{ id: "forest", name: "Forest", from: "#489a4e", to: "#fbce46", angle: 91 },
	{ id: "graphite", name: "Graphite", from: "#434343", to: "#000000", angle: 180 },
];

export const DEFAULT_GRADIENT = BUILT_IN_GRADIENTS[0];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function normalizeGradientAngle(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return ((Math.round(value) % 360) + 360) % 360;
}

function normalizeGradient(candidate: unknown): SavedGradient | null {
	if (!candidate || typeof candidate !== "object") return null;
	const raw = candidate as Partial<SavedGradient>;
	if (typeof raw.from !== "string" || !HEX_COLOR.test(raw.from)) return null;
	if (typeof raw.to !== "string" || !HEX_COLOR.test(raw.to)) return null;
	if (typeof raw.angle !== "number") return null;
	const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : crypto.randomUUID();
	const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : undefined;
	return {
		id,
		...(name ? { name } : {}),
		from: raw.from.toLowerCase(),
		to: raw.to.toLowerCase(),
		angle: normalizeGradientAngle(raw.angle),
	};
}

export function normalizeCustomGradients(candidates: unknown): SavedGradient[] {
	if (!Array.isArray(candidates)) return [];
	const seen = new Set<string>();
	const result: SavedGradient[] = [];
	for (const candidate of candidates) {
		const gradient = normalizeGradient(candidate);
		if (!gradient || seen.has(gradient.id)) continue;
		seen.add(gradient.id);
		result.push(gradient);
	}
	return result;
}

export function loadCustomGradients(): SavedGradient[] {
	return normalizeCustomGradients(loadAppSetting<unknown>(CUSTOM_GRADIENTS_KEY));
}

export function saveCustomGradients(gradients: SavedGradient[]): SavedGradient[] {
	const normalized = normalizeCustomGradients(gradients);
	saveAppSetting(CUSTOM_GRADIENTS_KEY, normalized);
	return normalized;
}

export type Gradient = Pick<SavedGradient, "from" | "to" | "angle">;

export function gradientToCss({ angle, from, to }: Gradient) {
	return `linear-gradient(${angle}deg, ${from.toLowerCase()}, ${to.toLowerCase()})`;
}

/** Reads a two-color linear gradient back from CSS; richer gradients return null. */
export function parseGradient(css: string): Gradient | null {
	const match = css.match(
		/^linear-gradient\(\s*([\d.]+)deg,\s*(#[0-9a-f]{6})(?: 0%)?,\s*(#[0-9a-f]{6})(?: 100%)?\s*\)$/i,
	);
	if (!match) return null;
	return { angle: normalizeGradientAngle(Number(match[1])), from: match[2], to: match[3] };
}
