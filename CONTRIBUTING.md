# Contributing to LocalPix

Thanks for helping. Bug reports, ideas, translations and code are all welcome.

## Bugs and ideas

[Open an issue](https://github.com/zingiber96/LocalPix/issues/new/choose) and
pick the form that fits. For a security problem, follow
[SECURITY.md](SECURITY.md) instead of opening an issue.

For a new feature or a large change, please open an issue before you write the
code, so we can agree on the approach first.

## Running LocalPix from source

You need [Node.js](https://nodejs.org/) 22 or newer.

```bash
git clone https://github.com/zingiber96/LocalPix.git localpix
cd localpix
git checkout dev
npm install

npm run app        # the desktop app
npm start          # or only the server, at http://localhost:3000
npm test           # the test suite
```

The [developer section of the README](README.md#for-developers) covers the
project layout, how to add an output format, and
[how to translate LocalPix](README.md#translating).

## Pull requests

1. Fork the repo and create your branch from `dev`.
2. Open the pull request into **`dev`, not `main`**. GitHub suggests `main`, so
   change the base branch. `main` only changes when a version is released.
3. Run `npm test` before you push. The same tests run on Linux, macOS and
   Windows once the pull request is open.
4. If users will notice the change, add a line under **Unreleased** in
   [CHANGELOG.md](CHANGELOG.md).

Some things to keep in mind:

- **LocalPix works offline.** Don't add uploads, telemetry or background
  network requests.
- **Keep it simple.** The interface is plain JavaScript with no build step.
  Please ask in an issue before you add a dependency.
- **New interface text** has to be translatable. See
  [Translating](README.md#translating).
- **Don't commit personal photos** as test files. They can contain your
  location.

LocalPix uses the [MIT License](LICENSE), and your contribution will be
released under it too.
