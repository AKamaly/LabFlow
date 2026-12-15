# VI file format notes

LabVIEW is a trademark of National Instruments.

These notes are the only format reference LabFlow's VI importer is written from (a clean-room process). They hold facts only: offsets, field sizes, block types, ids and observed meanings. No code, text or diagrams from any NI file are copied here.

**Status (2026-12-14):** only the container section is complete. It records the facts established with our own reader. Every other section is marked "Not yet documented" and needs licensed sample files. That research waits for the legal gate in `docs/interop/LEGAL.md`.

**Confidence key:** "established" means found with our own reader and now exercised by LabFlow's reader on synthetic files only; "observed in N fixtures" means seen in N licensed fixtures (none yet); "inferred" means reasoned, not seen.

**Where each section lands in code:** the container is read by `src/interop/rsrc.ts`. Every other section fills a field of the format profile in `src/interop/format.ts` (shown per section). The profile that ships is empty, so nothing below the container is decoded until these notes are filled and a profile is built from them.

## 1. Container

All integers are big-endian.

### 1.1 Header (32 bytes at offset 0)

| Offset | Size | Field | Confidence |
|---|---|---|---|
| 0 | 6 | Magic `RSRC\r\n` (`52 53 52 43 0D 0A`) | established |
| 6 | 2 | Version, u16 | established |
| 8 | 4 | File type, 4 characters | established |
| 12 | 4 | Creator, 4 characters | established |
| 16 | 4 | Info offset, u32 | established |
| 20 | 4 | Info size, u32 | established |
| 24 | 4 | Data offset, u32 | established |
| 28 | 4 | Data size, u32 | established |

### 1.2 Info area (at info offset)

| Position | Content | Confidence |
|---|---|---|
| info offset + 0 | A 32-byte copy of the header | established |
| info offset + 44 | u32: the block list's offset, relative to info offset | established |
| list base = info offset + (u32 at info offset + 44) | u32: block count minus 1 | established |
| list base + 4 + 12 * i | Block entry i (12 bytes, below) | established |

Block entry (12 bytes):

| Offset | Size | Field | Confidence |
|---|---|---|---|
| 0 | 4 | Block type, 4 characters | established |
| 4 | 4 | u32: section count minus 1 | established |
| 8 | 4 | u32: offset of this block's section table, relative to the list base | established |

Section entry (20 bytes, one per section, in the block's section table):

| Offset | Size | Field | Confidence |
|---|---|---|---|
| 0 | 4 | i32: section id | established |
| 4 | 4 | u32: name offset | established (base unknown, see 1.4) |
| 8 | 4 | u32: unused | established |
| 12 | 4 | u32: data offset, relative to the data offset in the header | established |

### 1.3 Section data (in the data area)

| Position | Content | Confidence |
|---|---|---|
| data offset + section data offset | u32: size in bytes | established |
| + 4 | The section's bytes | established |

### 1.4 Text

- STR#-style text is a u32 count, then that many Pascal strings (one length byte, then the bytes). Encoding: Mac OS Roman. Confidence: established.
- **Open:** what a section's name offset counts from, and what the value for "no name" is. Not yet documented. LabFlow's reader leaves names undefined until a resolver is supplied; our synthetic writer uses its own convention for tests only.
- **Open:** whether a stored count of 0xFFFFFFFF (a count of zero) occurs. LabFlow's reader treats it as damaged.

### 1.5 What the reader checks (LabFlow behaviour, not format facts)

- Magic present, else "Not a LabVIEW resource file".
- Info and data areas lie inside the file, and the info area starts with the header copy.
- Every table, entry and section lies inside its area. Any failure is an `InteropError`, never a crash.

## 2. File type codes per extension

Not yet documented. Profile field: `fileKinds`.

| Extension | File type code | Creator | Seen in |
|---|---|---|---|
| `.vi` | | | |
| `.ctl` | | | |
| `.llb` | | | |
| others | | | |

## 3. Block types a VI carries

Not yet documented. One row per block type, with its section ids and meaning.

| Meaning | Block type | Profile field | Seen in |
|---|---|---|---|
| Version | | `lvVersion` | |
| Icon (32 x 32) | | `icon` | |
| Connector pane | | `connector` | |
| Type descriptors | | `typeDescriptors.block` | |
| Panel heap | | `heapBlocks.panel` | |
| Diagram heap | | `heapBlocks.diagram` | |
| Library members (`.llb`) | | `llb` | |

## 4. Compression

Not yet documented. Which sections are compressed, the algorithm, and any size prefix. Profile field: `heap.compression` (`none`, `zlib`, or `zlib-sized` = u32 uncompressed size then a zlib stream; the reader supports these three).

## 5. Protection and the "diagram removed" marker

Not yet documented. Profile fields: `protection` (a list of known flags: block, section, byte offset, bit mask) and `diagramRemoved`.

Rules that hold whatever is found:
- Detection only reads a flag. Nothing tries to open, decrypt or bypass protection.
- Until a flag location is recorded, protection reads as "unknown", which is not treated as protected. A known flag set means protected.
- A protected VI's diagram heap is never read. The importer gets: "This VI is password protected. Import it as a bridge-only stub, or ask its owner for an unprotected copy."

## 6. Heap encoding

Not yet documented: the tag and class-id stream, how nesting opens and closes, how attributes are tagged, and how object positions, labels and constants are stored. Profile field: `heap.framing` turns bytes into open, leaf, close, attribute and end records; `src/interop/heap.ts` does the nesting, limits and attribute decoding.

## 7. Heap class-id table

Not yet documented. This waits for the legal gate. Profile field: `heap.classes`.

| Class id | Meaning (node, wire, structure, frame, tunnel, shift register, terminal, constant, subVI call, primitive) | Attributes | Seen in |
|---|---|---|---|

## 8. Type descriptor encoding

Not yet documented. Profile field: `typeDescriptors` (`split` frames the list, `codes` maps each type code to a decoder; descriptors may refer to others by index). One row per LabFlow type:

| LabFlow type | Type code and payload | Seen in |
|---|---|---|
| number (f64), integer (i32), unsigned (u32) | | |
| true/false | | |
| text | | |
| path | | |
| time | | |
| list (array) | | |
| record (cluster) | | |
| choice (enum) | | |
| waveform | | |
| error | | |

LabFlow mapping rule (ours, not a format fact): a record of exactly `status` (true/false), `code` (integer) and `source` (text) reads as LabFlow's error value. Unknown codes read as nothing (void) with a warning.

## 9. Version differences

Not yet documented: what changes across the LabVIEW versions of the fixtures.

## 10. Sources

- Our own reader: the container section (1).
- The public open-source `pylabview` documentation may be read for facts after its licence is checked; each fact taken from it is marked here. None yet. No code is copied.
