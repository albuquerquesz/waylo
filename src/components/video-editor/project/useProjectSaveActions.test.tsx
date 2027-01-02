import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { createProjectData } from "../projectPersistence";
import { useProjectSaveActions } from "./useProjectSaveActions";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
afterEach(() => vi.unstubAllGlobals());

const VIDEO = "/videos/demo.mp4";

function saveWith(saveProjectFile: () => Promise<unknown>) {
	vi.stubGlobal("window", {
		wayloAPI: { saveProjectFile },
		localStorage: { getItem: () => null },
	});
	const anything = (known: object) =>
		new Proxy(known, {
			get: (target, key) =>
				key in target ? target[key as keyof typeof target] : () => undefined,
		});
	const input = anything({
		project: anything({ currentProjectPath: "/videos/demo.project", lastSavedSnapshot: null }),
		currentSourcePath: VIDEO,
		currentProjectSnapshot: createProjectData(VIDEO, {}),
	}) as Parameters<typeof useProjectSaveActions>[0];
	let actions: ReturnType<typeof useProjectSaveActions> | undefined;
	const Probe = () => {
		actions = useProjectSaveActions(input);
		return null;
	};
	renderToStaticMarkup(
		<I18nProvider>
			<Probe />
		</I18nProvider>,
	);
	return actions?.saveProject(false, { silent: true, captureThumbnail: false });
}

it("warns when an autosave stops because the original cannot be backed up", async () => {
	const error = { code: "backup_failed", message: "No copy.", retryable: true };
	expect(await saveWith(() => Promise.reject(error))).toBe(false);
	expect(vi.mocked(toast.error).mock.calls).toEqual([
		[
			expect.stringContaining("were not saved"),
			expect.objectContaining({ id: "project-backup" }),
		],
	]);
});
