/**
 * Finds the camera the user picked. Device ids can change between launches, and a
 * fallback id may be stored while the camera is unplugged, so the label wins.
 */
export function findSavedCamera<T extends { deviceId: string; label: string }>(
	devices: T[],
	savedId: string | undefined,
	savedLabel: string | undefined,
): T | undefined {
	const byId = devices.find((device) => device.deviceId === savedId);
	if (!savedLabel || byId?.label === savedLabel) return byId;
	return devices.find((device) => device.label === savedLabel) ?? byId;
}
