export function supportsHudCaptureProtection(_platform: string): boolean {
	return false;
}

export function getHudCaptureExcludedProcessIds(
	_platform: string,
	_enabled: boolean,
	_processId: number,
): number[] {
	return [];
}
