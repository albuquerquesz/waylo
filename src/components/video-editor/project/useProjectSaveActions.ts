import { type RefObject, useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { timed } from "@/lib/perfProbe";
import { getSaveFailure, isStorageError } from "@/lib/runtime/runtimeErrors";
import { createProjectData, type EditorProjectData } from "../projectPersistence";
import type { useProjectState } from "../state/useProjectState";
import { cloneStructured, getErrorMessage } from "../videoEditorUtils";
import { createSaveQueue } from "./saveQueue";
import { shouldRemountAfterSave } from "./shouldRemountAfterSave";

const PROJECT_AUTOSAVE_DELAY_MS = 1_000;
const SAVE_ERROR_TOAST = "project-save-error";

type SaveProjectOptions = {
	silent?: boolean;
	remountPreviewAfterSave?: boolean;
	refreshLibraryAfterSave?: boolean;
	captureThumbnail?: boolean;
};

type UseProjectSaveActionsInput = {
	project: ReturnType<typeof useProjectState>;
	currentSourcePath: string | null;
	currentProjectSnapshot: EditorProjectData | null;
	currentPersistedEditorState: Parameters<typeof createProjectData>[1];
	projectDisplayName: string;
	hasUnsavedChanges: boolean;
	projectSaveDialogInputRef: RefObject<HTMLInputElement | null>;
	projectNameInputRef: RefObject<HTMLInputElement | null>;
	openProjectSaveDialog: (initialName: string) => Promise<boolean>;
	resolveProjectSaveDialog: (saved: boolean) => void;
	captureProjectThumbnail: () => Promise<string | null>;
	refreshProjectLibrary: () => Promise<void>;
	remountPreview: () => void;
};

function deriveDefaultProjectName(sourcePath: string, fallbackName: string): string {
	const segments = sourcePath.split(/[\\/]/).filter(Boolean);
	const fileName = segments[segments.length - 1] ?? "";
	const parentDir = segments[segments.length - 2] ?? "";
	const strippedFile = fileName.replace(/\.[^.]+$/, "");
	if (
		(strippedFile === "capture" || strippedFile === "recording" || strippedFile === "video") &&
		parentDir
	) {
		return parentDir;
	}
	return strippedFile || fallbackName || `project-${Date.now()}`;
}

export function useProjectSaveActions({
	project,
	currentSourcePath,
	currentProjectSnapshot,
	currentPersistedEditorState,
	projectDisplayName,
	hasUnsavedChanges,
	projectSaveDialogInputRef,
	projectNameInputRef,
	openProjectSaveDialog,
	resolveProjectSaveDialog,
	captureProjectThumbnail,
	refreshProjectLibrary,
	remountPreview,
}: UseProjectSaveActionsInput) {
	const {
		currentProjectPath,
		lastSavedSnapshot,
		projectSaveDialogDraft,
		projectNameDraft,
		setCurrentProjectPath,
		setLastSavedSnapshot,
		setIsSavingProjectDialog,
		setProjectNameDraft,
		setIsEditingProjectName,
		setIsSavingProjectName,
		setProjectBrowserOpen,
	} = project;
	const t = useScopedT("settings");
	// Autosaves report it too: the work on screen is not on disk until this is solved.
	const warnNotSaved = useCallback(
		(error?: unknown) => {
			const reason = t(`saveError.${getSaveFailure(error)}`);
			toast.error(`${t("saveError.notSaved")} ${reason}`, {
				id: SAVE_ERROR_TOAST,
				duration: 10_000,
			});
			return false;
		},
		[t],
	);
	const autosaveTimeoutRef = useRef<number | null>(null);
	const saveQueueRef = useRef<ReturnType<typeof createSaveQueue> | null>(null);
	const clearPendingAutosave = useCallback(() => {
		if (autosaveTimeoutRef.current !== null) {
			window.clearTimeout(autosaveTimeoutRef.current);
			autosaveTimeoutRef.current = null;
		}
	}, []);
	const queueSave = useCallback((task: () => Promise<boolean>, onTimeout?: () => void) => {
		saveQueueRef.current ??= createSaveQueue();
		return saveQueueRef.current(task, onTimeout);
	}, []);

	const saveProject = useCallback(
		async (forceSaveAs: boolean, options?: SaveProjectOptions) => {
			clearPendingAutosave();
			return queueSave(
				async () => {
					if (!currentSourcePath) {
						if (!options?.silent) toast.error("No video loaded");
						return false;
					}

					const captureThumbnail = options?.captureThumbnail ?? true;
					const refreshLibrary = options?.refreshLibraryAfterSave ?? true;
					let savedSourcePath: string | null = null;
					try {
						const projectData =
							currentProjectSnapshot?.videoPath === currentSourcePath
								? currentProjectSnapshot
								: createProjectData(
										currentSourcePath,
										currentPersistedEditorState,
										lastSavedSnapshot?.projectId ?? null,
									);
						savedSourcePath = projectData.videoPath;
						const fileNameBase =
							currentSourcePath
								.split(/[\\/]/)
								.pop()
								?.replace(/\.[^.]+$/, "") || `project-${Date.now()}`;
						let targetPath = forceSaveAs
							? undefined
							: (currentProjectPath ?? undefined);

						if (!forceSaveAs && !targetPath) {
							const activeProject = await window.wayloAPI.loadCurrentProjectFile();
							if (activeProject.success && activeProject.path) {
								targetPath = activeProject.path;
								setCurrentProjectPath(activeProject.path);
							}
						}
						const thumbnail = captureThumbnail
							? await captureProjectThumbnail()
							: undefined;
						if (!forceSaveAs && !targetPath && options?.silent) {
							const autoName = deriveDefaultProjectName(
								currentSourcePath,
								projectDisplayName || fileNameBase,
							);
							const namedResult = await window.wayloAPI.saveProjectFileNamed(
								projectData,
								autoName,
								thumbnail,
								"rename",
							);
							if (namedResult.canceled) return false;
							if (!namedResult.success) return warnNotSaved();
							toast.dismiss(SAVE_ERROR_TOAST);
							if (namedResult.path) setCurrentProjectPath(namedResult.path);
							setLastSavedSnapshot(
								cloneStructured(
									createProjectData(
										projectData.videoPath,
										projectData.editor,
										namedResult.projectId ?? projectData.projectId ?? null,
									),
								),
							);
							if (refreshLibrary) await refreshProjectLibrary();
							return true;
						}
						if (forceSaveAs || !targetPath) {
							if (options?.silent) return false;
							return await openProjectSaveDialog(projectDisplayName || fileNameBase);
						}

						const result = await window.wayloAPI.saveProjectFile(
							projectData,
							fileNameBase,
							targetPath,
							thumbnail,
						);
						if (result.canceled) {
							if (!options?.silent) toast.info("Project save canceled");
							return false;
						}
						if (!result.success) {
							if (options?.silent) return warnNotSaved();
							toast.error(result.message || "Failed to save project");
							return false;
						}

						toast.dismiss(SAVE_ERROR_TOAST);
						if (result.path) setCurrentProjectPath(result.path);
						setLastSavedSnapshot(
							timed("save.clone", () =>
								cloneStructured(
									createProjectData(
										projectData.videoPath,
										projectData.editor,
										result.projectId ?? projectData.projectId ?? null,
									),
								),
							),
						);
						if (refreshLibrary) await refreshProjectLibrary();
						if (!options?.silent) toast.success(`Project saved to ${result.path}`);
						return true;
					} catch (error) {
						if (options?.silent || isStorageError(error)) return warnNotSaved(error);
						throw error;
					} finally {
						if (
							savedSourcePath !== null &&
							shouldRemountAfterSave({
								requested: options?.remountPreviewAfterSave,
								previewSourcePath: currentSourcePath,
								savedSourcePath,
							})
						)
							remountPreview();
					}
				},
				() => {
					console.warn("[save] A save task timed out; later saves will continue.");
					if (options?.silent) warnNotSaved();
					else toast.error("Saving the project timed out");
				},
			);
		},
		[
			clearPendingAutosave,
			queueSave,
			currentSourcePath,
			currentProjectSnapshot,
			currentPersistedEditorState,
			currentProjectPath,
			lastSavedSnapshot,
			setCurrentProjectPath,
			setLastSavedSnapshot,
			openProjectSaveDialog,
			projectDisplayName,
			captureProjectThumbnail,
			refreshProjectLibrary,
			remountPreview,
			warnNotSaved,
		],
	);

	useEffect(() => {
		window.wayloAPI.setHasUnsavedChanges(hasUnsavedChanges);
	}, [hasUnsavedChanges]);
	useEffect(
		() => window.wayloAPI.onRequestSaveBeforeClose(() => saveProject(false)),
		[saveProject],
	);
	useEffect(() => {
		if (!currentSourcePath || !hasUnsavedChanges) {
			clearPendingAutosave();
			return;
		}
		autosaveTimeoutRef.current = window.setTimeout(() => {
			autosaveTimeoutRef.current = null;
			void saveProject(false, {
				silent: true,
				remountPreviewAfterSave: false,
				refreshLibraryAfterSave: !currentProjectPath,
				captureThumbnail: false,
			});
		}, PROJECT_AUTOSAVE_DELAY_MS);
		return clearPendingAutosave;
	}, [
		clearPendingAutosave,
		currentProjectPath,
		currentSourcePath,
		hasUnsavedChanges,
		saveProject,
	]);
	useEffect(() => clearPendingAutosave, [clearPendingAutosave]);

	const saveProjectWithName = useCallback(
		async (name: string, mode: "rename" | "copy" = "rename") => {
			const trimmedName = name.trim();
			if (!trimmedName) {
				toast.error("Project name is required");
				return false;
			}
			if (!currentSourcePath) {
				toast.error("No video loaded");
				return false;
			}
			let savedSourcePath: string | null = null;
			try {
				const projectData =
					currentProjectSnapshot?.videoPath === currentSourcePath
						? currentProjectSnapshot
						: createProjectData(
								currentSourcePath,
								currentPersistedEditorState,
								lastSavedSnapshot?.projectId ?? null,
							);
				savedSourcePath = projectData.videoPath;
				const result = await window.wayloAPI.saveProjectFileNamed(
					projectData,
					trimmedName,
					await captureProjectThumbnail(),
					mode,
				);
				if (result.canceled) {
					toast.info("Project save canceled");
					return false;
				}
				if (!result.success) {
					toast.error(result.message || "Failed to save project");
					return false;
				}
				toast.dismiss(SAVE_ERROR_TOAST);
				if (result.path) setCurrentProjectPath(result.path);
				setLastSavedSnapshot(
					cloneStructured(
						createProjectData(
							projectData.videoPath,
							projectData.editor,
							result.projectId ?? projectData.projectId ?? null,
						),
					),
				);
				await refreshProjectLibrary();
				toast.success(result.path ? `Project saved to ${result.path}` : "Project saved");
				return true;
			} catch (error) {
				if (isStorageError(error)) return warnNotSaved(error);
				throw error;
			} finally {
				if (
					savedSourcePath !== null &&
					shouldRemountAfterSave({
						previewSourcePath: currentSourcePath,
						savedSourcePath,
					})
				)
					remountPreview();
			}
		},
		[
			currentSourcePath,
			currentProjectSnapshot,
			currentPersistedEditorState,
			lastSavedSnapshot,
			setCurrentProjectPath,
			setLastSavedSnapshot,
			captureProjectThumbnail,
			refreshProjectLibrary,
			remountPreview,
			warnNotSaved,
		],
	);

	const handleProjectSaveDialogSubmit = useCallback(
		async (event?: React.FormEvent<HTMLFormElement>) => {
			event?.preventDefault();
			const name = projectSaveDialogDraft.trim();
			if (!name) {
				toast.error("Project name is required");
				projectSaveDialogInputRef.current?.focus();
				return;
			}
			setIsSavingProjectDialog(true);
			let saved = false;
			try {
				saved = await saveProjectWithName(name, "copy");
			} catch (error) {
				toast.error(getErrorMessage(error));
			} finally {
				setIsSavingProjectDialog(false);
			}
			if (saved) resolveProjectSaveDialog(true);
			else {
				projectSaveDialogInputRef.current?.focus();
				projectSaveDialogInputRef.current?.select();
			}
		},
		[
			projectSaveDialogDraft,
			setIsSavingProjectDialog,
			projectSaveDialogInputRef,
			resolveProjectSaveDialog,
			saveProjectWithName,
		],
	);

	const closeProjectNameEditor = useCallback(() => {
		setProjectNameDraft(projectDisplayName);
		setIsEditingProjectName(false);
	}, [setProjectNameDraft, setIsEditingProjectName, projectDisplayName]);
	const handleProjectNameSubmit = useCallback(
		async (event?: React.FormEvent<HTMLFormElement>) => {
			event?.preventDefault();
			const name = projectNameDraft.trim();
			if (!name) return closeProjectNameEditor();
			setIsSavingProjectName(true);
			let saved = false;
			try {
				saved = await saveProjectWithName(name, "rename");
			} catch (error) {
				toast.error(getErrorMessage(error));
			} finally {
				setIsSavingProjectName(false);
			}
			if (saved) setIsEditingProjectName(false);
			else {
				projectNameInputRef.current?.focus();
				projectNameInputRef.current?.select();
			}
		},
		[
			projectNameDraft,
			setIsSavingProjectName,
			setIsEditingProjectName,
			projectNameInputRef,
			closeProjectNameEditor,
			saveProjectWithName,
		],
	);
	const handleSaveProject = useCallback(() => saveProject(false), [saveProject]);
	const handleSaveProjectAs = useCallback(async () => {
		if (await saveProject(true)) setProjectBrowserOpen(false);
	}, [saveProject, setProjectBrowserOpen]);

	return {
		saveProject,
		handleSaveProject,
		handleSaveProjectAs,
		handleProjectSaveDialogSubmit,
		closeProjectNameEditor,
		handleProjectNameSubmit,
	};
}
