# Interop fixtures

LabVIEW is a trademark of National Instruments.

**None collected yet.** The tests in `src/interop/` run on synthetic files from our own writer,
`test/fixtures/interop/make-rsrc.ts`. See `docs/interop/LEGAL.md` for the policy.

## Allowed origins

A fixture comes only from:
- an open-source VI library whose licence allows it (the licence file is stored beside the fixture);
- a VI a maintainer authors in a licensed LabVIEW install for this purpose;
- a VI a contributor gives with written permission.

Never from `vi.lib`, NI toolkits or the runtime.

## Layout

One folder per fixture: the file, plus `SOURCE.md`.

```
docs/interop/fixtures/<name>/
  <name>.vi
  SOURCE.md
  LICENSE (open-source fixtures only)
```

## SOURCE.md template

```
# <name>

- Origin: open-source library <name and URL> | authored by a maintainer | contributed by <name>, permission <date and reference>
- Licence: <SPDX id>
- Saved by LabVIEW version: <version>
- Covers: <structures, types, subVI calls, typedef, class, library, protected>
- Notes: <anything the format researcher should know>
```

## Coverage target

At least 40 fixtures covering every structure, the common types, subVI calls, a typedef, a class, a library, and one
password-protected VI (to test refusal).
