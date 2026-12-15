# Format notes from public files

Layout facts the real-file reader (`src/interop/lv*.ts`) relies on. Every fact was read from the bytes of public open-source files in a local copy of the public set (`public-vis/`, not redistributed; the repositories are listed in `PUBLIC-RESULTS-DATA.md`); none comes from NI documentation or NI code. Names for tags and classes are ours (`src/interop/lvnames.ts`).

Labels:
- **observed**: seen directly in the bytes, with the file and offset given.
- **derived**: follows from observed facts plus a count over the whole set (the count is given).
- **inferred**: our best reading; it can be wrong and is marked where code depends on it.

Offsets: "file @N" means byte N of the file; "heap @N" means byte N of the inflated panel (FPHb) or diagram (BDHb) heap. Example files are under `public-vis/`. Abbreviations: P = `emilybache__Parrot-Refactoring-Kata/LabVIEW/Parrot/Compute Base Speed for Voltage.vi` (LabVIEW 20.0), R = `EasonNYC__NASA-Robot-2014-Labview/Last5lines (SubVI).vi` (13.0), G = `G-CLI__G-CLI/LabVIEW Source/Argument Parser/Option Set Class/Create Options Set.vi` (15.0.1).

## 1. Container

1.1 observed. The 32-byte header holds a 6-byte magic, a u16 format version (3), a 4-byte file type and creator, then the info area offset and size, then the data area offset and size (all u32, big endian). File types seen: LVIN 1586 files, LVCC 117 files. P @0.

1.2 observed. In the info area, u32 at +48 is the offset (from the start of the info area) of the section name table. Each named section's name is a Pascal string at that offset plus the section's name offset. P: info size 1450, u32 at +48 = 1416, and the VI's own name sits at info +1416.

1.3 derived. The first section of the LVSR block carries the VI's own file name (1703 of 1703 parsed files).

1.4 observed. The vers block starts with a BCD major version, then a byte whose high nibble is the minor and low nibble the fix version. P: 0x20 0x00 = 20.0. Versions in the set: 8.2 to 25.1.

1.5 observed. A zero-byte file (`G-CLI__G-CLI/rust-proxy/test_data/test.vi`) is the one container failure; it is a placeholder, not a damaged VI.

## 2. Password digest (detection only)

2.1 derived. The BDPW block starts with a 16-byte digest. In 1586 of 1586 VIs it equals the MD5 of the empty string, which we read as "no password". The reader compares only that digest with the empty one; it never derives, tests or removes a password. Controls (117) have no BDPW block and are reported as "unknown", which is not treated as protected.

## 3. Panel and diagram heaps (the "b" layout, LabVIEW 2009 and later)

3.1 observed. A heap section is a u32 (the inflated size) then a zlib stream. The inflated stream starts with a u32 that gives the length of the rest. P: FPHb inflates to 8421 bytes, first u32 8417.

3.2 observed. After that u32 the stream is a sequence of records. Each starts with a u16 command: bits 15 to 13 give the content size (0 none, 1 to 5 bytes, 6 length-prefixed, 7 no content, a flag), bit 12 says attributes follow, bits 11 and 10 give the scope (0 opens an object, 1 is a leaf, 2 closes the open object), bits 9 to 0 the tag (0x3FF means an i32 tag follows). Attributes: a count, then per attribute an i8 key and an i16 value. Lengths: one byte below 0xFE, 0xFF then u16, 0xFE then u32 (one constant in the set uses 0xFE with a length of 800008 bytes). R heap @971: `19 [-2=99,-3=326]` opens an object of class 99 with id 326.

3.3 derived. With 3.2, all 3306 "b" heaps in the set parse with balanced opens and closes and end exactly at the stream end.

3.4 observed. Attribute keys: -2 is the object class, -3 its id within the heap, -5 an element count, -6 an explicit index.

3.5 observed. Tags used by the reader (heap offsets in R unless named): 0x12B terminal list (@985), 0x4F owner or inner object (@1005), 0x13A type index (@1014), 0x129 terminal bounds inside its node (@1017), 0xCB flags (@980), 0x2D bounds top, left, bottom, right as i16 (@1261), 0x50 main terminal of a growable node (@1318), 0x52 its element list (@1280), 0x8A field index of an element (@1114), 0xEA primitive id, 0x22 text, 0x9E label object, 0x26C flattened constant value, 0x5E frames, 0x14E node list, 0x108 wire list, 0xC3 plane list, 0xF5 the diagram's top object.

### 3.6 Panel

3.6.1 derived. Panel objects are class 18 holders whose 0x53 child is the visible object and whose 0x13A is the type. The last byte of the visible object's 0xCB flags has bit 0 set for indicators and clear for controls: 7400+ panel terminals, 0 exceptions against the wiring direction on the diagram.

3.6.2 observed. The connector pane is the class 127 object (tag 0x45) on the panel root. 0x43 holds the pattern (P: 4815 for the 4-2-2-4 pattern); 0x49 lists slots, each with an optional -6 index (otherwise the previous index plus one) and a 0x1F reference to the panel object's id. P: slot 11 is "Parrot in", slot 8 "error in", slot 0 "error out", slot 2 "Adjusted Base Speed", slot 3 "Parrot out".

3.6.3 inferred. For pattern 4815, slots 0 to 3 run up the right column from the bottom and 8 to 11 up the left column. Only the slot numbers are used; geometry is not.

### 3.7 Diagram

3.7.1 derived. Terminal direction: bit 0x8000 of a terminal's 0xCB flags means it receives data. Over the set, wire sources had it clear in 43698 of 43698 cases; wire sinks had it set in 47081 of 48426 (the rest are frame-border terminals, decoded separately). The bit is set only on wired sinks: an input left unwired has it clear too. For an unwired terminal the reader takes bit 0 of the inner object's 0xCB flags (set on outputs); over the primitives and subVI calls of the set this agreed with every wired terminal's direction (0 exceptions). The reader's order: bit 0x8000 set means input; a terminal that starts a wire is an output; else the inner bit 0.

3.7.2 observed. A wire (class 23) lists terminal ids in 0x12B; the first is the source, the rest are sinks.

3.7.3 observed. Class 22 is a panel terminal on the diagram; its 0x4F refers to the panel object id. Class 21 whose 0x4F is class 19 is a constant; class 19 holds the type index and the flattened value in 0x26C, big endian. P: the constant 24.0 is `40 38 00 00 00 00 00 00`.

3.7.4 observed. Class 47 is a primitive; 0xEA holds its id. P: 0x41C (1052) is the node users label "Multiply" elsewhere.

3.7.5 derived. A primitive's terminals are ordered, per direction, by their top coordinate in 0x129. Checked against labelled nodes and terminal types: Logical Shift (1081, 56 uses) has the shift count on top (i8/i16/i32) and the value below; Select (1516, 253 uses) has the boolean in the middle; Quotient & Remainder (1056) has the remainder output on top.

3.7.6 observed. Class 49 is a subVI call, its label (0x9E) the VI file name; each terminal's inner object carries 0xDC, the callee's connector slot. P: "Compute Base Speed.vi" with terminals on slots 0 to 11. Classes 197, 260 and 292 use the same terminal layout (derived: 0xDC is present on the terminals of all three classes in the set); 260 and 292 are read as dynamic dispatch calls (inferred: labels are class method names).

3.7.7 observed. Growable nodes name their main terminal in 0x50 and their elements in order in 0x52. G heap @529: class 99, main inner object 196 (the output cluster), elements 188, 449, 218 with field indices 0 (absent), 3 and 2 in 0x8A. R heap @971: class 99 with the input cluster as main and five outputs on fields 0 to 4.

3.7.8 derived, from user labels on the node: class 99 is Unbundle By Name when the main terminal receives and Bundle By Name when it sends (5 labels); 52 Bundle (1), 54 Unbundle (signature: one record in, its fields out), 58 Build Array (signature), 62 Concatenate Strings (signature: strings in, one string out), 68 Index Array (2), 276 Initialize Array (1), 370 Merge Errors (2).

3.7.9 observed. Structures: class 32 For loop, 33 While loop, 44 Case. Their 0x5E list holds the frames; each frame has a node list (0x14E), a plane (0xC3, class 29) whose 0x12B holds terminals and constants, and a wire list (0x108).

3.7.10 derived. Loop terminals: class 34 is a tunnel whose 0x12B lists the inner then the outer terminal; 38 is the For count; 39 and 40 are the left and right shift register halves, paired by 0xF7 and 0xAB; 0xA8 holds the iteration terminal (class 36); 0x1BE the stop terminal (class 37). Case tunnels (45) list one inner terminal per frame, then the outer one; class 46 is the selector. Its inner object's 0x12B lists the selector's terminals inside each frame, then the outer one; an inner one that starts a wire carries the selector value into that frame (observed, G heap: Parse Arguments.vi), so the reader adds an input tunnel for it.

3.7.11 inferred. A While loop stops on true when bit 0x10000 of the stop terminal's flags is set (seen 188 times with it, 18 without). A tunnel indexes when the outer type is an array of the inner type.

3.7.12 observed. Case selector values: 0x256 lists entries (class 930) with low (0x1F), high (0x20) and frame (0x23); an absent value is 0. Text selectors index into a sorted string table (0x258). A frame no entry points at is the default (inferred). Entries also carry 0x21 and 0x22: 1 on the ranges and 0 on the single values of `Libraries/Tektronix DPO MSO 2000 4000 Series/Private/Is Channel Enabled.vi` (dhstuart repo), meaning not settled. Where every frame has entries and the selector is an integer, the default frame is not identified yet (36 programs in the set fail to compile on it). An error cluster selector has entries 0 and 1; entry 0 is the No Error frame and 1 the Error frame (derived: over 496 No Error and 502 Error frames read this way, the Error frames hold 0.21 nodes on average, mostly the error wired straight through, and the No Error frames 4.73). The reader wires the error to the Case directly and names the frames Error and No Error, which LabFlow's Case matches on the status.

3.7.13 derived, with the meaning of 0x20 inferred. Diagram disable and conditional disable structures are class 205 (labels such as "Enabled", "Disabled", "TARGET_TYPE==RT" and " Default "). Frames sit in 0x5E as on a Case. Tunnels are class 206, listing one inner terminal per frame and then the outer one; bit 0 of the tunnel object's flags marks an output. 0x20 holds the index of the frame that was active when the file was saved (absent: 0) and 0x4D the frame on view; the label shows the frame on view. In about 120 instances checked against frame names (Enabled, Disabled, conditions), 0x20 was not contradicted once. The reader runs only the 0x20 frame (LabFlow `disable.always` with that frame enabled) and gives an output tunnel that frame leaves unwired its type's default.

3.7.14 derived. Loop tunnel modes and the For loop stop. On an output loop tunnel (class 34), 0x27F = 1 is an indexing tunnel and 0x27F = 2 a concatenating one: over the set, 15 outputs have 0x27F = 2, and each of the 14 whose inner value has a known type takes a list of the outer type ([u8] in, [u8] out), and every 0x27F = 1 output whose types are known has an outer list of the inner type. A conditional tunnel also carries 0x283, a reference to a class 374 object listed among the loop's terminals: its 0x12B lists the inner terminal that takes the condition and an outer one, and its 0xAA refers back to the tunnel (example: `Source/API/Filter By.vi`, SoftwareMinimalist Tree-Map-API, tunnel 1417 and condition 1435). 24 conditional tunnels in the set, all with 0x27F = 1. A For loop with a conditional terminal has 0x1BE like a While loop (class 37), with the same bit 0x10000 for stop if true (25 of the 31 such For loops; the other 6 continue while true); the other 477 For loops have no 0x1BE. The reader gives these to LabFlow's concatenating and conditional tunnels and its For loop stop terminal.

### 3.8 Types

3.8.1 observed. VCTP is a u32 size and a zlib stream: a u32 count, then type descriptors (u16 length, u8 flags with 0x40 meaning a label follows, u8 type code, payload), then a u16 count of top-level indices. P ends exactly at the stream end.

3.8.2 derived. A heap type index h maps to descriptor top[(first - 1) + (h - 1)], where first is the second u16 of DTHP. Checked on every typed terminal of P (Adjusted Base Speed, the constant 24.0, Multiply, Max & Min all resolve to a double).

3.8.3 observed. Type codes used: 0x01 to 0x08 integers (i8, i16, i32, i64, u8, u16, u32, u64), 0x09 to 0x0B floats, 0x0C to 0x0E complex, 0x15 to 0x17 enums, 0x21 boolean, 0x30 string, 0x32 path, 0x40 array, 0x50 cluster, 0x53 variant, 0x70 refnum, 0xF1 typedef wrapper. Each numeric code reads as the LabFlow kind of the same name (single as f32, extended as ext, complex single as c64); complex extended has no LabFlow kind and reads as c128. Flattened constants: integers and floats big endian, a complex number its real part then its imaginary part; an extended constant (16 bytes) is not read and starts at 0.

3.8.4 derived. A refnum (0x70) starts its payload with a u16 kind. Counts over the set: 0x1E class 3344, 0x19 user event 1629, 0x0E VISA 1002, 0x08 VI reference 835, 0x01 not identified 807, 0x20 data value reference 460, 0x11 notifier 297, 0x12 queue 135, and fewer of 0x15 (FPGA), 0x17 event registration, 0x22 TDMS, 0x02 byte stream, 0x05 TCP. For notifier, queue and user event a u16 count follows and, when it is at least 1, the element's descriptor index at payload +4. For a class, a u8 at payload +4 is the total length of the qualified name, then Pascal names (library, then class file) up to a zero byte. The refnum's own label is the last Pascal string of the payload. The reader maps VISA to a session, queue, notifier and user event to their LabFlow types with the element, and a class to its private data type (section 5); others read as void.

3.8.5 derived. A typedef (0xF1): a u32, a u32 name count, the Pascal names, then the nested descriptor directly, with no pad byte. Over the 4291 typedefs in the set, the nested flags and type code read as valid at that place in every one; with a pad byte after an odd name length, 1752 did not. The nested descriptor's own length field need not fit inside the typedef, so the typedef's end bounds it.

3.8.6 observed. A cluster element can carry an empty label; the reader names it by position (`field1`, `field2`, ...).

### 3.9 Links to other files

3.9.1 observed. The diagram's link section LIbd lists the files the diagram calls. Each record holds a link type (such as `IUVI`), the file name, and a `PTH0` path: a u32 length, a u16 kind, a u16 component count and that many Pascal components. Kind 1 is relative to the calling file, where an empty component goes up one level and the first one leaves the calling file itself. Kind 0 is absolute; a first component in angle brackets (`<instrlib>`, `<vilib>`) names a symbolic root. Example: `Libraries/California Instruments iX Series/Public/Initialize.vi` (dhstuart repo), LIbd @448: `Error Query.vi`, kind 1, components "", "Utility", "Error Query.vi", which is `Public/Utility/Error Query.vi`.

3.9.2 derived. The evaluation resolves a call by its link path before its name: a relative path against the calling file, a symbolic one to the single file in the repo whose path ends with the rest of it. With this, the calls that reached a same-named VI in another driver folder (413 compile error lines in one repo) dropped to 3.

## 4. Not decoded

4.1 The "c" heap layout (FPHc and BDHc, LabVIEW 8.x; 50 files) leaves attribute values and contents out of the stream and is not read.
4.2 Panel default values (DFDS) are not read; controls start at their type's default.
4.3 Classes not identified or not mapped yet, by count in the set: 147 (380, labelled Format Into String), 140 (217, property nodes), 333 (206; it holds a frame and pairs of class 336 border nodes, left and right, linked through a class 345 object; the outer types of most pairs read as void, that is refnum kinds the reader does not map), 50 (106, a reference to this VI), 108 (89, labelled Compound Arithmetic), 169 (invoke nodes), 72, 261, 185 (labelled Replace Array Subset), 41, 213, 146 (labelled Scan From String), 189 (labelled Delete From Array).
4.4 Comparison primitives other than Equal? (1103 to 1105, 1110 to 1118) are not named: their order cannot be settled from the set without labels.
4.5 Unbundle By Name on an error cluster translates only when status is the one element in use (a Case on the error gives it); LabFlow has no node that takes code or source out of an error. Data value references and class inheritance (a child object on a parent's wire, where classes read as records) have no LabFlow counterpart in the translator yet. Type Cast translates only between text, true/false, number types and lists of them; casts of records, references and data value references stay unmapped.

## 5. Class private data

5.1 observed. A `.lvclass` file is XML. Its property `NI.LVClass.FlattenedPrivateDataCTL` (Type="Bin") holds text in a six-bit alphabet: each character minus 0x21 ('!') gives six bits, most significant first. JKI State Machine Objects `src/SMO/SMO.lvclass`: the decoded bytes start with a header, then a container with the `RSRC` magic and the LVCC file type within the first 256 bytes: the class's private data control.

5.2 derived. The private data type is the control's top-level typedef named `<Class>.lvclass`, `<Class>.ctl` that holds a cluster (other typedefs of the class can come first in the top list). 72 of the 74 class files in the set resolve this way; one is an interface with no private data property, one (`Broken.lvclass` in a test folder) has no such typedef. Classes inside the private data are resolved the same way, by file name in the same repo; a class that holds itself reads as void where it repeats.

LabVIEW is a trademark of National Instruments.
