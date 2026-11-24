export interface RemountAfterSaveInput {
	/** Explicit caller choice; `false` (autosave) always wins. */
	requested?: boolean;
	/** Media path the preview element is showing. */
	previewSourcePath: string | null;
	/** Media path stored in the project that was just written. */
	savedSourcePath: string | null;
}

/**
 * The preview used to remount after every manual save. That was a workaround
 * for the thumbnail capture, which seeked the visible video and spun up a
 * second WebGL renderer. Thumbnails no longer touch the preview, so a save
 * only needs a fresh preview when the media it points at is a different file.
 */
export function shouldRemountAfterSave({
	requested,
	previewSourcePath,
	savedSourcePath,
}: RemountAfterSaveInput): boolean {
	if (requested === false) return false;
	return previewSourcePath !== savedSourcePath;
}
