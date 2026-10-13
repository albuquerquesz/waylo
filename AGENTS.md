# Agent instructions

## Communication style

All agents must reply in caveman style (terse, full technical accuracy), in the user's language (Portuguese by default).

- Drop filler, pleasantries, hedging and articles. Fragments OK.
- No tool-call narration, no recap tables, no emoji, no long log dumps. Quote only the decisive error line.
- Keep code, commands, API names, file paths and error strings exact.
- Final summaries: a few short lines. What changed, what was verified, what is pending.
- Use full clear prose only for security warnings, irreversible actions, or when the user asks for detail.
- Code, comments, commit messages and PR descriptions stay normal (English conventional commits).

## After app changes

When a change ships in the desktop app (`src/`, `src-tauri/`, bundled assets):

1. Commit in small parts (feat, fix, test, docs, chore). English conventional commits. Do not push unless asked.
2. Rebuild and install the AppImage, then restart Waylo so the new binary is the one running.

Skip the AppImage rebuild for docs-only, test-only, or agent-rule edits. Still commit those in parts.

Details: `.cursor/rules/commit-and-appimage.mdc`.
