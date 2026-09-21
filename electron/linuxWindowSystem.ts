export type LinuxWindowSystem = "wayland" | "x11" | null;

function normalizeWindowSystem(value: string | undefined): Exclude<LinuxWindowSystem, null> | null {
	const normalized = value?.trim().toLowerCase();
	return normalized === "wayland" || normalized === "x11" ? normalized : null;
}

function getCommandLineWindowSystem(
	argv: readonly string[],
): Exclude<LinuxWindowSystem, null> | null {
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--ozone-platform") {
			return normalizeWindowSystem(argv[index + 1]);
		}

		if (argument.startsWith("--ozone-platform=")) {
			return normalizeWindowSystem(argument.slice("--ozone-platform=".length));
		}
	}

	return null;
}

export function getExplicitLinuxWindowSystem(
	env: NodeJS.ProcessEnv,
	argv: readonly string[] = [],
): Exclude<LinuxWindowSystem, null> | null {
	return (
		getCommandLineWindowSystem(argv) ??
		normalizeWindowSystem(env.RECORDLY_OZONE_PLATFORM) ??
		normalizeWindowSystem(env.OZONE_PLATFORM) ??
		normalizeWindowSystem(env.ELECTRON_OZONE_PLATFORM_HINT)
	);
}

export function resolveLinuxWindowSystem(
	env: NodeJS.ProcessEnv,
	argv: readonly string[] = [],
): LinuxWindowSystem {
	return (
		getExplicitLinuxWindowSystem(env, argv) ??
		normalizeWindowSystem(env.XDG_SESSION_TYPE) ??
		(env.WAYLAND_DISPLAY ? "wayland" : env.DISPLAY ? "x11" : null)
	);
}

export function shouldUseX11HudCompatibilityMode(
	env: NodeJS.ProcessEnv,
	argv: readonly string[] = [],
): boolean {
	return (
		getExplicitLinuxWindowSystem(env, argv) === null &&
		resolveLinuxWindowSystem(env, argv) === "wayland" &&
		Boolean(env.DISPLAY) &&
		env.RECORDLY_NATIVE_WAYLAND !== "1"
	);
}

let effectiveLinuxWindowSystem: LinuxWindowSystem | undefined;

export function configureLinuxWindowSystem(
	appendSwitch: (name: string, value: string) => void,
	env: NodeJS.ProcessEnv = process.env,
	argv: readonly string[] = process.argv,
): LinuxWindowSystem {
	const explicit = getExplicitLinuxWindowSystem(env, argv);
	const resolved = resolveLinuxWindowSystem(env, argv);

	if (
		(resolved === "wayland" && shouldUseX11HudCompatibilityMode(env, argv)) ||
		(explicit === "x11" && !getCommandLineWindowSystem(argv))
	) {
		appendSwitch("ozone-platform", "x11");
		effectiveLinuxWindowSystem = "x11";
		return effectiveLinuxWindowSystem;
	}

	effectiveLinuxWindowSystem = resolved;
	return effectiveLinuxWindowSystem;
}

export function getLinuxWindowSystem(
	env: NodeJS.ProcessEnv = process.env,
	argv: readonly string[] = process.argv,
): LinuxWindowSystem {
	if (env === process.env && argv === process.argv && effectiveLinuxWindowSystem !== undefined) {
		return effectiveLinuxWindowSystem;
	}

	return resolveLinuxWindowSystem(env, argv);
}
