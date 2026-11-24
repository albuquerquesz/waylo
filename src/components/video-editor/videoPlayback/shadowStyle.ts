import { VIDEO_SHADOW_LAYER_PROFILES } from "@/lib/exporter/shadowProfile";

function clampIntensity(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.min(1, Math.max(0, value));
}

function formatNumber(value: number): string {
	// Trim float noise such as 0.35000000000000003 without losing precision that matters.
	return String(Number(value.toFixed(4)));
}

/**
 * CSS `box-shadow` for the native preview frame, built from the same three
 * layers the exporter draws (VIDEO_SHADOW_LAYER_PROFILES scaled by the
 * shadow intensity).
 *
 * The exporter blurs each layer with a Gaussian of standard deviation
 * `blurScale * intensity`. CSS `box-shadow` takes a blur radius whose Gaussian
 * has half that standard deviation, so the radius written here is doubled to
 * land on the same blur.
 */
export function buildVideoShadowBoxShadow(intensity: number): string | undefined {
	const strength = clampIntensity(intensity);
	if (strength <= 0) return undefined;
	return VIDEO_SHADOW_LAYER_PROFILES.map((layer) => {
		const offsetY = layer.offsetScale * strength;
		const blurRadius = layer.blurScale * strength * 2;
		const alpha = layer.alphaScale * strength;
		return `0 ${formatNumber(offsetY)}px ${formatNumber(blurRadius)}px rgba(0,0,0,${formatNumber(alpha)})`;
	}).join(", ");
}
