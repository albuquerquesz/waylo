# Contribution Guidelines

Thank you for considering contributing to this project! By contributing, you help make this project better for everyone. Please take a moment to review these guidelines to ensure a smooth contribution process.

Areas where help is especially valuable:
- Export optimisations
- Native screen recording for Linux
- Wallpaper submissions
- Extensions (device frames, click effects, render hooks — see [EXTENSIONS.md](./EXTENSIONS.md))

## How to Contribute

1. **Fork the Repository**
   - Click the "Fork" button at the top right of this repository to create your own copy.

2. **Clone Your Fork**
   - Clone your forked repository to your local machine:
     ```bash
     git clone https://github.com/your-username/Recordly.git
     ```

3. **Create a New Branch**
   - Create a branch for your feature or bug fix:
     ```bash
     git checkout -b feature/your-feature-name
     ```

4. **Make Changes**
   - Make your changes.

5. **Test Your Changes**
   - Test your changes thoroughly to ensure they work as expected and do not break existing functionality.

6. **Commit Your Changes**
   - Commit your changes with a clear and concise commit message:
     ```bash
     git add .
     git commit -m "Add a brief description of your changes"
     ```

7. **Push Your Changes**
   - Push your branch to your forked repository:
     ```bash
     git push origin feature/your-feature-name
     ```

8. **Open a Pull Request**
   - Go to the original repository and open a pull request from your branch. Provide a clear description of your changes and the problem they solve.

## Tests

`npm test` runs the shared frontend used by the Tauri AppImage. The Electron
backend is legacy and is not bundled in that app.

- `npm test -- cursor` runs frontend tests matching a path or name fragment.
- `npm run test:changed` runs tests affected by uncommitted changes, including
  legacy tests if their dependencies changed. After committing, use
  `npm run test:changed -- --changed HEAD~1` to check the last commit.
- `npm run test:tauri` runs the Rust runtime tests.
- `npm run test:legacy` runs the retained Electron backend tests.
- `npm run test:all` runs both JavaScript suites before changes shared by both runtimes.

Choose checks for the changed behavior. Cursor rendering changes also use
`python3 scripts/test-native-cursor-rendering.py` in a desktop session. This
compares native preview and Canvas output in WebKitGTK.

Keep tests that exercise observable behavior, error handling, compatibility or
real rendering. Avoid source-string assertions and comparisons between two
identical instances; neither verifies the claimed integration behavior. Keep
separate cases when they protect distinct boundaries such as seek, pause,
resolution, codecs or security rules.

## Reporting Issues

If you encounter a bug or have a feature request, please open an issue in the [Issues](https://github.com/webadderallorg/Recordly/issues) section of this repository. Provide as much detail as possible to help us address the issue effectively.

## Style Guide

- Write clear, concise, and descriptive commit messages.
- Include comments where necessary to explain complex code.

## License

By contributing to this project, you agree that your contributions will be licensed under the [MIT License](./LICENSE).

Thank you for your contributions!
