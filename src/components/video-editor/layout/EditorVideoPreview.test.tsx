import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { AnnotationRegion } from "../types";
import { EditorVideoPreview } from "./EditorVideoPreview";

const playback = vi.hoisted(() => ({ props: {} as { annotationRegions?: unknown } }));
vi.mock("../VideoPlayback", () => ({
	default: (props: typeof playback.props) => {
		playback.props = props;
		return null;
	},
}));

it("plays the annotations at their time in the recording, like the exports", () => {
	const annotation = { id: "cover", type: "blur", startMs: 500, endMs: 750 } as AnnotationRegion;
	const recorded = [{ ...annotation, startMs: 1000, endMs: 1500 }];
	const props = {
		appearance: { padding: {}, webcam: {} },
		timeline: { annotationRegions: [annotation] },
		audio: {},
		effectiveAnnotationRegions: recorded,
	} as unknown as Parameters<typeof EditorVideoPreview>[0];
	renderToStaticMarkup(<EditorVideoPreview {...props} />);
	expect(playback.props.annotationRegions).toBe(recorded);
});
