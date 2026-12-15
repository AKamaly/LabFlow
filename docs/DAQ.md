# DAQ devices in LabFlow

LabFlow drives three families of data acquisition (DAQ) devices through packs that ship with it:

| Pack | Devices | Vendor library | Status |
|---|---|---|---|
| `daq-labjack` (LabJack DAQ) | LabJack T4, T7, T8 over USB, Ethernet or WiFi | LabJack LJM | Tested against fake libraries |
| `daq-mcc` (MCC DAQ) | Measurement Computing USB and Ethernet devices supported by uldaq | MCC uldaq | Tested against fake libraries |
| `daq-nidaqmx` (NI-DAQmx, experimental) | Devices the NI-DAQmx driver supports | The public DAQmx C API in your installed NI-DAQmx driver | Experimental, untested on real hardware |

All three packs show in Tools > Packs... as "Comes with LabFlow". You can turn any of them off; you cannot uninstall them.

The NI-DAQmx pack is experimental and has not been run on real hardware or against a real NI-DAQmx driver. It works on Windows and Linux only: NI publishes no DAQmx driver for macOS, so on a Mac its nodes fail with error 5801 and say so. See "NI-DAQmx (experimental)" below. When the Instruments window sees an NI USB device (USB vendor id 0x3923) on a Mac, it says that a Mac cannot drive it.

## What has been verified

Be exact about this when you talk about DAQ support:

- **Tested:** every node, against fake LJM and uldaq libraries. One set of fakes is plain JavaScript. The other is real C, compiled at test time, that exports the same function names and signatures. The C fakes are loaded through the same path a real library takes: the native host process, koffi and `dlopen`. The C tests check argument marshalling (string lists, arrays, in/out values, a 712-byte struct passed by value, and memory the library fills in the background). They also check that a library crash fails only that node, and that Abort during a blocked read settles in under a second.
- **Tested:** the SIM device in each pack.
- **Not run:** any real LabJack or MCC device, and the real LJM or uldaq library. Neither was installed on the development Mac, and no device was attached. Function prototypes and constants come from LabJack's LJM User's Guide, LabJack's `ljm_constants.json`, and MCC's `uldaq.h`. They were not checked against a live library.

## Installing the vendor libraries

LabFlow never downloads or installs vendor software. Install the library yourself, then restart LabFlow:

- **LabJack LJM:** run LabJack's macOS installer from LabJack's website. It installs `/usr/local/lib/libLabJackM.dylib`.
- **MCC uldaq:** build MCC's uldaq source release (it needs libusb) and run `make install`. This puts `libuldaq.dylib` in `/usr/local/lib`.

LabFlow looks for the library in this order:

1. The `library` field in the Open node's config, if set.
2. The `LABFLOW_LJM_LIBRARY` or `LABFLOW_ULDAQ_LIBRARY` environment variable.
3. The standard paths: `/usr/local/lib`, then `/opt/homebrew/lib`.

If the library is missing, Open fails with error 5801 and this text:

> LabJack LJM is not installed. Install it from LabJack's website, then restart LabFlow.

(or the same sentence for "MCC uldaq" and "MCC's website").

## The nodes

The LabJack and MCC packs have the same nine nodes, namespaced by pack, for example `daq-labjack/aiRead`. The NI-DAQmx pack is task based and has its own sixteen nodes (see its section). Generated port lists: `docs/daq-node-reference.md` (`node scripts/daq-reference.mjs`).

| Node | What it does |
|---|---|
| Open | Opens a device: empty for the first device found, an identifier, or `SIM`. Outputs session, model, serial, simulated. |
| Analog Read (`aiRead`) | One reading of each named channel, in volts. |
| Analog Write (`aoWrite`) | Sets analog outputs: one value for all channels, or a list with one value per channel. |
| Digital Read (`diRead`) | Reads digital lines (LabJack) or ports (MCC). |
| Digital Write (`doWrite`) | Sets digital lines or ports. |
| Scan Start (`scanStart`) | Starts a hardware-timed scan: channels, rate in S/s, scans per read. Outputs the actual rate. |
| Scan Read (`scanRead`) | Waits for the next block. Outputs one waveform per channel (dt = 1 / actual rate) and the backlog in scans. |
| Scan Stop (`scanStop`) | Stops the scan. |
| Close | Stops any scan and releases the device. It runs even when error in is set. |

Every device a run opens is closed when the run ends or is aborted, whether or not the program calls Close.

### LabJack channel names

These are LJM register names: `AIN0`, `DAC0`, `FIO0`, `EIO3`, `CIO1`, and so on.

- `channels` takes text (`"AIN0, AIN1"`) or a list.
- Analog Read and Scan Start have a `range` config in volts. 0 keeps the device's setting; any other value writes `AIN#_RANGE` first.
- Open config:
  - `deviceType`: ANY, T4, T7 or T8.
  - `connection`: ANY, USB, TCP, ETHERNET or WIFI.
  - `library`: a path to the LJM library file.
- The identifier can be a serial number, an IP address, or a device name.
- Scans use `LJM_eStreamStart` and `LJM_eStreamRead`. Scan Read blocks until LJM has "scans per read" scans ready.

### MCC channel names

- **Analog inputs:** `0`, `1`, ... (`AI0` and `CH0` also work).
- **Analog outputs:** `0`, `1`, ... (`AO0` and `DAC0` also work).
- **Digital:** whole ports, by name (`AUXPORT`, `FIRSTPORTA`, `FIRSTPORTB`) or by uldaq `DigitalPortType` number. Before the first read or write, LabFlow sets the port's direction.
- **`range` config:** a uldaq Range. The offered values are BIP60VOLTS, BIP10VOLTS, BIP5VOLTS, BIP1VOLTS, UNI10VOLTS and UNI5VOLTS. Check which ones your device supports.
  - Analog input default: BIP10VOLTS.
  - Analog output default: UNI5VOLTS.
- **`mode` config:** SINGLE_ENDED or DIFFERENTIAL.
- **Scans:** a scan covers a run of channels in order (`0, 1, 2, 3`), because `ulAInScan` takes a low and a high channel.
  - LabFlow runs it continuously, into a circular buffer of 10 reads, and at least one second of data.
  - Scan Read polls `ulAInScanStatus` and copies the next block.
  - If the device laps the buffer before LabFlow reads it, Scan Read fails with an overrun error. It never returns overwritten samples.

### The SIM device

Type `SIM` as the device in either pack's Open. It needs no library and no hardware.

- **Analog input n:** reads back the last value written to analog output n. If nothing was written, it reads (n + 1) / 10 V.
- **Digital lines:** read back what was written to them.
- **Scans:** a 10 Hz sine of amplitude n + 1 on channel n.

Reports label SIM values Simulated.

## NI-DAQmx (experimental)

The `daq-nidaqmx` pack calls the public NI-DAQmx C API in the driver you installed (`nicaiu.dll` on Windows, `libnidaqmx.so` on Linux). Status, stated exactly:

- **Experimental.** The manifest, the pack's name in the Pack Manager and every node's help say so.
- **Not tested on real hardware.** No NI driver and no NI device was available. Function names, signatures and constant values come from NI's public C reference and were not checked against a live driver.
- **Tested:** every node, against a fake binding (plain JavaScript) and against a fake DAQmx library in C, compiled at test time, that exports the same function names and signatures. The C fake is loaded through the real path (native host process, koffi, a loaded library). Those tests check string, double and array marshalling, pointer-sized task handles, in/out values, the size-query convention of `DAQmxGetSysDevNames`, error text through `DAQmxGetExtendedErrorInfo`, a library crash failing only that node, and Abort during a blocked read settling in under a second.
- **Not available on macOS.** NI ships no DAQmx driver for macOS. On a Mac every node that needs the library fails with error 5801 and the text: "NI-DAQmx is not available on macOS: NI publishes the driver for Windows and Linux only. Run this program on a Windows or Linux computer that has NI-DAQmx installed."
- **No simulated device.** To try the pack without hardware, make a simulated device in NI MAX (or `nidaqmxconfig` on Linux) and use its name, for example `Dev1`. The driver treats it like a real one.

LabFlow never downloads or installs the driver. Install NI-DAQmx yourself, then restart LabFlow. It looks for the library in this order:

1. The `library` field of Create Task or Devices, if set.
2. The `LABFLOW_NIDAQMX_LIBRARY` environment variable.
3. The standard paths: `C:\Windows\System32\nicaiu.dll` on Windows; `/usr/lib/x86_64-linux-gnu/libnidaqmx.so`, `/usr/lib64/libnidaqmx.so`, `/usr/lib/libnidaqmx.so`, `/usr/local/lib/libnidaqmx.so` on Linux. These paths are a best guess; if your install differs, set the library field or the environment variable.

### The task model

DAQmx works on tasks, not on open devices. A program creates a task, adds channels to it, optionally sets timing, starts it, reads or writes, then stops and clears it. The session wire carries the task. A task holds all analog inputs, or all analog outputs, or all digital inputs, or all digital outputs, or counters, as DAQmx requires.

| Node | DAQmx call | What it does |
|---|---|---|
| Devices (`devices`) | `DAQmxGetSysDevNames`, `DAQmxGetDevProductType` | Lists device names and product types. Not tied to a task. |
| Create Task (`createTask`) | `DAQmxCreateTask` | Makes an empty task and gives its session. |
| Create AI Voltage Channel | `DAQmxCreateAIVoltageChan` | `Dev1/ai0`, `Dev1/ai0:3` or a list. Min and max in volts. Config `terminal`: DEFAULT, RSE, NRSE, DIFF, PSEUDO_DIFF. |
| Create AO Voltage Channel | `DAQmxCreateAOVoltageChan` | `Dev1/ao0`. Min and max in volts. |
| Create DI/DO Line | `DAQmxCreateDIChan`, `DAQmxCreateDOChan` | Config `direction` (input or output) and `grouping` (PER_LINE or ALL_LINES). |
| Create Counter Edge Count | `DAQmxCreateCICountEdgesChan` | Config `edge`, `direction` (UP, DOWN, EXTERNAL) and `initial`. |
| Configure Sample Clock Timing | `DAQmxCfgSampClkTiming`, `DAQmxGetSampClkRate` | Rate, samples per channel, FINITE or CONTINUOUS. Outputs the rate the driver chose. |
| Start Task, Stop Task | `DAQmxStartTask`, `DAQmxStopTask` | |
| Wait Until Done | `DAQmxWaitUntilTaskDone` | For finite tasks. Timeout -1 waits without limit. |
| Read Analog F64 | `DAQmxReadAnalogF64` | N samples per channel. Outputs `data` (one list per channel), `waveforms` (dt = 1 / the sample clock rate, 1 s with no clock) and the first value. |
| Write Analog F64 | `DAQmxWriteAnalogF64` | A number, a flat list or one list per channel. Config `autoStart`. |
| Read Digital Lines | `DAQmxReadDigitalLines` | `data` is one list of 0 and 1 per channel. |
| Write Digital Lines | `DAQmxWriteDigitalLines` | Same data shapes as Write Analog. Any value other than 0 is written as 1. |
| Read Counter | `DAQmxReadCounterScalarU32` | The current count. |
| Clear Task (`clear`) | `DAQmxStopTask`, `DAQmxClearTask` | Releases the task. It runs even when an error comes in (its error input is `errorIn`). |

Notes:

- Channel names are DAQmx physical channel names, as text (`"Dev1/ai0:3, Dev1/ai7"`) or a list of text.
- Data is channel-major (DAQmx `GroupByChannel`). A flat list for N channels splits evenly: the first channel gets the first part.
- A read must return exactly the samples asked for. A shortfall is reported as error 5805 instead of returning data of unknown layout. A timeout is a DAQmx error (-200284) and is reported as 5803.
- Every task a run creates is cleared when the run ends or is aborted, whether or not the program calls Clear Task.
- A task handle is a pointer. The driver passes it as a 64-bit integer, which works on the 64-bit Windows and Linux builds LabFlow runs on.

### Errors

DAQmx reports errors as negative return codes (positive codes are warnings, which LabFlow ignores). When a call fails, LabFlow immediately calls `DAQmxGetExtendedErrorInfo`, which describes the last error on the calling thread, and falls back to `DAQmxGetErrorString`. The node's error out then reads, for example:

> DAQmxCreateAIVoltageChan failed: DAQmx error -200220 (Device identifier is invalid. Device Identifier: Dev9 Status Code: -200220).

The error out code is one of the LabFlow DAQ codes below (5803 for a DAQmx error, 5802 when Create Task fails); the DAQmx code is in the text.

## Error codes

| Code | Meaning |
|---|---|
| 5801 | The vendor library is not installed (for NI-DAQmx on a Mac: DAQmx does not exist for macOS). |
| 5802 | The device could not be opened (none found, no match, or the library refused). |
| 5803 | The vendor library returned an error. The text includes the library's own error text, from `LJM_ErrorToString`, `ulGetErrMsg` or `DAQmxGetExtendedErrorInfo`. |
| 5804 | The session is missing, closed or cleared, from another pack, or lost because the native host restarted. |
| 5805 | Wrong scan state: already running, not started, overrun, or a library crash during a scan. |
| 5806 | A bad channel name or value list. |

## How it is built

- `src/io/ffi.ts`: the `FfiBinding` interface. `HostFfi` sends calls to the native host process. `findLibrary` and the "not installed" message also live here. `useFfi` is the test hook that swaps in a fake binding.
- `src/engine/native/host.mts`: the `ffi` and `ffiMem` requests.
  - Calls go by C prototype text.
  - `$mem` arguments are memory the host allocates and reads back.
  - `keep` holds a block at a fixed address for a scan buffer the library fills in the background.
- `src/io/daq/labjack.ts`, `src/io/daq/mcc.ts`: the two drivers. `src/io/daq/sim.ts`: the SIM device. `src/io/daq/nodes.ts`: the nine nodes, built once per pack.
- `packs/daq-labjack`, `packs/daq-mcc`: the pack folders.
- `packs/daq-nidaqmx`: the NI-DAQmx pack. `daqmx.ts` is the driver (prototypes, constants, task table), `entry.ts` the nodes, `fake-binding.ts` and `c-fake.ts` the test fakes. Tests: `src/io/daq/nidaqmx.test.ts` and `nidaqmx-native.test.ts`. `src/engine/packs/bundled.ts` registers them.

A crash in a vendor library kills only the native host process:

- The node that was calling fails with "The LabJack LJM library crashed in LJM_eStreamRead. Any open device was closed; open it again."
- Later calls on that session fail with 5804.

Abort also kills the host. That is the only way to interrupt a blocked native read. This also ends any `native.call` running at the same moment.
