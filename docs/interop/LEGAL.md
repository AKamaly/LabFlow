# LabVIEW interoperability: policy

LabVIEW is a trademark of National Instruments (an Emerson company). LabFlow is not affiliated with or endorsed by National Instruments or Emerson.

LabFlow reads files that users made in LabVIEW so they can move their own work into LabFlow. This file sets the
lines that every interoperability feature holds.

## Lines that hold

- No NI file (`vi.lib`, `resource/`, toolkits, runtime, icons, fonts, artwork) is opened, copied, bundled or
  translated by LabFlow or its build. A clean-room guard (`scripts/clean-room-hashes.mjs`, `scripts/clean-room-guard.test.ts`)
  fails if any file in the repo or a build is byte-identical to a file on a reference list of vendor files.
- The format reader is developed only from public open-source VI files whose licences allow it (see
  `PUBLIC-RESULTS.md`), and from synthetic files written by our own test writer. None of those files are
  redistributed in this repository.
- Password-protected diagrams are never decoded. Detection only reads a flag; a protected VI is imported as a
  bridge-only stub.
- No NI-compiled code runs inside LabFlow. Anything that needs NI software runs in the user's own licensed LabVIEW
  or LabVIEW Runtime, through the bridge (`docs/interop/BRIDGE.md`).

## Licensed fixtures

The fixture set in `docs/interop/fixtures/` is empty. `FIDELITY.md` reports it as "pending legal" until fixtures with
recorded origins and licences are added. The importer's measured results on public files are in `PUBLIC-RESULTS.md`.
