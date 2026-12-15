# The LabVIEW bridge

LabVIEW is a trademark of National Instruments.

The bridge lets a LabFlow program run a VI on another PC where the user has their own licensed LabVIEW or LabVIEW Runtime. It is how LabFlow reaches what it does not translate: NI DAQmx, FPGA host interfaces, toolkits, `vi.lib`, and password-protected VIs. All of that runs inside the user's own LabVIEW, never in LabFlow.

```
LabFlow (Mac)                                   Windows PC or VM
  lv.call node                                    LabFlow gateway (G, ours)
    -> src/io/lvbridge.ts  -- TCP, JSON lines -->   VI Server -> the user's VI
                                                    on their own licensed LabVIEW
```

## Pieces

| Piece | Where | Status |
|---|---|---|
| Protocol spec | `bridge/labview-gateway/README.md` | Written (version 1) |
| G gateway | `bridge/labview-gateway/` | NOT BUILT (to be written in LabVIEW) |
| Client | `src/io/lvbridge.ts` | Built, tested against a fake gateway |
| `lv.call` node | `src/engine/nodes/lvbridge.ts` | Built, registered in `registerAll` |
| Fake gateway for tests | `test/fixtures/interop/fake-bridge.ts` | Built |
| Token in the Keychain | main process | Not wired yet (see "For the controller") |
| "Run through bridge" quick fix | importer | Waits for the importer |

## Address and token

- Address: `LVBRIDGE::host::port`, for example `LVBRIDGE::lab-pc.local::6342`.
- The gateway shows a token on its PC. The user pastes it into LabFlow once; main keeps it in the macOS Keychain.
- The engine asks for the token through `setBridgeTokenProvider((resource) => token)`. With no token, the run stops with: "No bridge token is saved for host:port. Paste the token shown by the bridge on that PC into LabFlow's bridge settings."
- A wrong token stops the run with: "The LabVIEW bridge at host:port refused the token. Copy the token shown by the bridge on that PC and paste it into LabFlow again."

## Client API (`src/io/lvbridge.ts`)

- `LvBridgeClient.connect(resource, token, { signal, timeoutMs })` says `hello` and checks the protocol version.
- `call(vi, inputs, { signal, timeoutMs })` gives `{ outputs, error }`. `error` is the VI's own error out. A gateway failure rejects with `BridgeError` (`code`, `lvCode`).
- `info(vi)` gives the connector: inputs (name, type, required) and outputs (name, type).
- `list(folder)` gives `{ name, kind }` entries.
- `abort(callId)` asks the gateway to stop a call. Aborting the signal passed to `call` does this too, and the call rejects at once with an `AbortError`.
- `getBridge(resource, signal)` shares one connection per address and reopens it if it closed. `closeAllBridges()` closes them all.
- `fromWire` and `toWire` convert values between the wire form and LabFlow values, checking every shape and naming the terminal on a mismatch.

## The `lv.call` node

- Config: `host` (the bridge address), `vi` (the path on the bridge PC), `connector` (the stored `info` answer), `timeoutMs` (0 means no limit).
- Ports: one per connector terminal, with ids `vi:<terminal name>`, plus `error in` and `error out`.
- `refreshLvCallConfig(host, vi)` asks the bridge for the connector and gives a fresh config (edit time). `lvCallConfigFromInfo` builds one from an `info` answer.
- Run behaviour:
  - error in carries an error: the VI is not called; outputs are defaults; error out is error in.
  - Unwired optional terminals are left out of the call, so the VI keeps its own defaults.
  - The VI's own error, a gateway failure (not found, busy, aborted by the gateway, internal, timeout) and an output of the wrong shape all come out on error out. Gateway failures without a LabVIEW code use code 58001.
  - Link failures (bad address, unreachable, wrong token, protocol mismatch, no token, connection lost) stop the run with a plain message.
  - Abort cancels the call within 1 s and tells the gateway.
- Effects: `instrument`, because the VI may drive real hardware.

## Tests

- `src/io/lvbridge.test.ts`: address parsing; hello with the token; `call` round-trips a record and an array; `list` and `info`; the VI's error and a gateway failure; abort within 1 s (by signal and by call id); call timeout; wrong token; unreachable bridge; protocol mismatch; dropped connection; every value conversion.
- `src/engine/nodes/lvbridge.test.ts`: ports from the connector; the round trip through the node; VI error and gateway failure to error out; wrong output shape to error out; error in skips the call; abort within 1 s; wrong and missing token; config from `info`.

NOT RUN: the gateway on a Windows PC with LabVIEW, and a DAQmx read VI called from LabFlow on the Mac.

## For the controller

- Main: read the token from the Keychain and install it with `setBridgeTokenProvider` in the engine process.
- Engine: call `closeAllBridges()` at the end of a run and on quit, like the Modbus clients.
- Editor: when `host` or `vi` changes in the Inspector, call `refreshLvCallConfig` and store the result.
