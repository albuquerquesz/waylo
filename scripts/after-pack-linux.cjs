const fs = require("node:fs/promises");
const path = require("node:path");

/**
 * Electron chooses its Ozone backend before the app's JavaScript runs, so a
 * Wayland compatibility switch cannot be appended from electron/main.ts.
 * Wrap the Linux executable during packaging instead, allowing the decision
 * to remain conditional at launch time for AppImage and unpacked builds.
 */
exports.default = async function afterPackLinux(context) {
	if (context.electronPlatformName !== "linux") {
		return;
	}

	const executableName = context.packager.executableName;
	const executablePath = path.join(context.appOutDir, executableName);
	const realExecutableName = `${executableName}-bin`;
	const realExecutablePath = path.join(context.appOutDir, realExecutableName);

	await fs.rename(executablePath, realExecutablePath);
	await fs.writeFile(
		executablePath,
		`#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

for arg in "$@"; do
  case "$arg" in
    --ozone-platform|--ozone-platform=*)
      exec "$SCRIPT_DIR/${realExecutableName}" "$@"
      ;;
  esac
done

if [ "\${RECORDLY_NATIVE_WAYLAND:-}" != "1" ] &&
   [ "\${XDG_SESSION_TYPE:-}" = "wayland" ] &&
   [ -n "\${DISPLAY:-}" ]; then
  exec "$SCRIPT_DIR/${realExecutableName}" --ozone-platform=x11 "$@"
fi

exec "$SCRIPT_DIR/${realExecutableName}" "$@"
`,
		{ mode: 0o755 },
	);
	await fs.chmod(executablePath, 0o755);
};
