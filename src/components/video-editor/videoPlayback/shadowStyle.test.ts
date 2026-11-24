import { describe, expect, it } from "vitest";
import { VIDEO_SHADOW_LAYER_PROFILES } from "@/lib/exporter/shadowProfile";
import { buildVideoShadowBoxShadow } from "./shadowStyle";

function parseLayers(css: string) {
	return css.split("), ").map((part) => {
		const match = /0 ([\d.]+)px ([\d.]+)px rgba\(0,0,0,([\d.]+)/.exec(part);
		if (!match) throw new Error(`unparseable layer: ${part}`);
		return { offsetY: Number(match[1]), blurRadius: Number(match[2]), alpha: Number(match[3]) };
	});
}

describe("buildVideoShadowBoxShadow", () => {
	it("is empty when the shadow is off", () => {
		expect(buildVideoShadowBoxShadow(0)).toBeUndefined();
		expect(buildVideoShadowBoxShadow(-1)).toBeUndefined();
		expect(buildVideoShadowBoxShadow(Number.NaN)).toBeUndefined();
	});

	it("matches the exporter layers at full intensity", () => {
		// Exporter (modernFrameRenderer): offset 12/4/2, blur sigma 48/16/8, alpha .7/.5/.3.
		expect(buildVideoShadowBoxShadow(1)).toBe(
			"0 12px 96px rgba(0,0,0,0.7), 0 4px 32px rgba(0,0,0,0.5), 0 2px 16px rgba(0,0,0,0.3)",
		);
	});

	it.each([
		0.1, 0.35, 0.5, 0.8, 1,
	])("scales every exporter layer value by intensity %s", (intensity) => {
		const layers = parseLayers(buildVideoShadowBoxShadow(intensity) as string);
		expect(layers).toHaveLength(VIDEO_SHADOW_LAYER_PROFILES.length);
		layers.forEach((layer, index) => {
			const profile = VIDEO_SHADOW_LAYER_PROFILES[index];
			expect(layer.offsetY).toBeCloseTo(profile.offsetScale * intensity, 3);
			// CSS box-shadow radius is twice the Gaussian sigma the exporter uses.
			expect(layer.blurRadius).toBeCloseTo(profile.blurScale * intensity * 2, 3);
			expect(layer.alpha).toBeCloseTo(profile.alphaScale * intensity, 3);
		});
	});

	it("clamps intensity above 1", () => {
		expect(buildVideoShadowBoxShadow(3)).toBe(buildVideoShadowBoxShadow(1));
	});
});
