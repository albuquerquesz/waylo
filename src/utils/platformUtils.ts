/** Kept for shortcut API compatibility; Hyprland has no macOS modifier mode. */
export const isMac = async (): Promise<boolean> => {
	return false;
};

/**
 * Gets the modifier key symbol based on the platform
 */
export const getModifierKey = async (): Promise<string> => {
	return "Ctrl";
};

/**
 * Gets the shift key symbol based on the platform
 */
export const getShiftKey = async (): Promise<string> => {
	return "Shift";
};

/**
 * Formats a keyboard shortcut for display based on the platform
 * @param keys Array of key combinations (e.g., ['mod', 'D'] or ['shift', 'mod', 'Scroll'])
 */
export const formatShortcut = async (keys: string[]): Promise<string> => {
	return keys
		.map((key) => {
			if (key.toLowerCase() === "mod") return "Ctrl";
			if (key.toLowerCase() === "shift") return "Shift";
			return key;
		})
		.join(" + ");
};
