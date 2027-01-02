import { renderToStaticMarkup } from "react-dom/server";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { createProjectData } from "../projectPersistence";
import { useProjectSaveActions } from "./useProjectSaveActions";

vi.mock("sonner", () => ({
	toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const TOAST = "project-save-error";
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

const failure = (code: string, reason?: string) =>
	Promise.reject({ code, message: "Internal.", retryable: true, details: { reason } });

it.each([
	["the original cannot be backed up", () => failure("backup_failed", "disk_full"), "Free up"],
	["only the project does not fit", () => failure("storage_failed", "disk_full"), "Free up"],
	[
		"the folder is read-only",
		() => failure("storage_failed", "permission_denied"),
		"not allowed to write",
	],
	["the error is unknown", () => Promise.reject(new Error("gone")), "Check the folder"],
	["the save reports a failure", async () => ({ success: false }), "Check the folder"],
])("warns when an autosave stops because %s", async (_case, save, advice) => {
	expect(await saveWith(save)).toBe(false);
	expect(vi.mocked(toast.error).mock.calls).toEqual([
		[expect.stringContaining("were not saved"), expect.objectContaining({ id: TOAST })],
	]);
	expect(vi.mocked(toast.error).mock.calls[0][0]).toContain(advice);
	expect(toast.dismiss).not.toHaveBeenCalled();
});

it("removes the warning once a save works", async () => {
	expect(await saveWith(async () => ({ success: true, path: "/videos/demo.project" }))).toBe(
		true,
	);
	expect(toast.error).not.toHaveBeenCalled();
	expect(toast.dismiss).toHaveBeenCalledWith(TOAST);
});

it("stays quiet when an autosave is canceled", async () => {
	expect(await saveWith(async () => ({ success: false, canceled: true }))).toBe(false);
	expect(toast.error).not.toHaveBeenCalled();
});
