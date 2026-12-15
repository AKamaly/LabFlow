# Contributing to LabFlow

Thanks for helping. LabFlow is MIT licensed, and contributions are accepted under the same licence.

## Set up

```sh
npm ci
npm run build
npx electron .
```

Node.js 24 is required (`.nvmrc`). macOS 14 or later is the tested platform.

## Before you open a pull request

```sh
npm run typecheck
npm test
```

If you changed the UI, also run the Playwright test for that area after `npm run build`, for example
`npx playwright test e2e/smoke.spec.ts`.

## House rules

- **One edit path.** Every change to a program goes through an `EditOp` applied by the `DocStore` in main. Do not
  mutate documents anywhere else; undo and redo depend on it.
- **Tests first for engine and model changes.** Vitest tests live beside the code (`*.test.ts`).
- **No NI material.** Never add NI files, icons, glyphs, fonts, screenshots or text copied from NI products or
  documentation. All artwork is our own. Name LabVIEW, TestStand or NI only to describe compatibility. See
  `docs/interop/LEGAL.md`.
- **Hardware honesty.** Say whether a change was checked on a real instrument or only on a simulator or fake
  library, in the pull request and in any doc you touch.
- **Commit messages:** `[area] brief description`, for example `[engine] fix shift register reset on abort`.

## Reporting bugs

Open an issue with the LabFlow version (LabFlow > About), macOS version, what you did, what you expected and what
happened. Attach the program (`.lfp`) if you can, and the log (Help > Show Log Folder).

Security issues: see [SECURITY.md](SECURITY.md), not the issue tracker.
