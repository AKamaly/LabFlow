# LabFlow bridge gateway: protocol spec (version 1)

LabVIEW is a trademark of National Instruments.

**Status: NOT BUILT.** This folder will hold our own G gateway, to be built in a licensed LabVIEW install. This README is the spec to build it from. The LabFlow side is done and tested against a fake gateway (`test/fixtures/interop/fake-bridge.ts`, which follows this spec and is the reference behaviour when the text is unclear).

## 1. What the gateway is

- A small LabVIEW application (VI Server plus a TCP listener) that runs on a Windows PC or VM where the user has their own licensed LabVIEW or LabVIEW Runtime.
- LabFlow on the Mac connects to it over TCP, using the address `LVBRIDGE::host::port`.
- It loads and runs VIs on that PC (DAQmx, FPGA host interfaces, toolkits, `vi.lib`, protected VIs) and sends the results back. Everything NI runs inside the user's own LabVIEW, never in LabFlow.

## 2. Transport and framing

- TCP. The port is set in the gateway's config; there is no fixed default. Bind to the interface the user picks (default: all).
- Each message is one JSON object, UTF-8, on one line, ended by LF (`\n`). A CR before the LF is allowed. No pretty printing.
- A line may be up to 16 MiB. LabFlow closes the connection on a longer line or on a line that is not JSON.
- One connection can carry many requests. Requests may be pipelined, and replies may come in any order: match them by `id`.

## 3. Envelope

Request (LabFlow to gateway):

```json
{ "id": "r7", "op": "call", ... }
```

- `id`: a string, unique on this connection. LabFlow sends `r1`, `r2`, and so on.
- `op`: `hello`, `call`, `list`, `info` or `abort`.

Reply (gateway to LabFlow), exactly one per request:

```json
{ "id": "r7", "ok": true, "result": { ... } }
{ "id": "r7", "ok": false, "error": { "code": "not-found", "message": "No VI at C:\\tests\\x.vi.", "lvCode": 7 } }
```

- `error.code`: one of the codes in section 6.
- `error.message`: plain words for a person. LabFlow shows it prefixed with "LabVIEW bridge: ".
- `error.lvCode`: optional. The LabVIEW error code when there is one. LabFlow puts it on the node's error out.

LabFlow ignores a reply whose `id` it is not waiting for (for example a late answer to a call it already aborted).

## 4. Session start: `hello` and the token

The first request on every connection is `hello`:

```json
{ "id": "r1", "op": "hello", "protocol": 1, "client": "LabFlow", "token": "<token>" }
```

- The gateway shows a token on its own screen (generated once, long and random, at least 128 bits, for example 32 hex characters). The user pastes it into LabFlow once; LabFlow keeps it in the macOS Keychain.
- Compare the token in constant time.
- Right token: `{ "id": "r1", "ok": true, "result": { "server": "<name and version>", "protocol": 1 } }`.
- Wrong token, or any other op before `hello`: reply `ok: false` with code `unauthorized`, then close the connection. LabFlow tells the user: "The LabVIEW bridge at host:port refused the token. Copy the token shown by the bridge on that PC and paste it into LabFlow again."
- `protocol` in the reply must be 1. LabFlow refuses any other value with a message asking to update one side.
- Suggested: after 5 wrong tokens from one address in a minute, refuse that address for a minute.

## 5. Operations

### 5.1 `call`: run a VI

```json
{ "id": "r2", "op": "call", "vi": "C:\\tests\\scale.vi", "inputs": { "settings": { "gain": 1.5, "label": "ch0" }, "counts": [1, 2, 3] } }
```

- `vi`: an absolute path on the gateway PC.
- `inputs`: terminal name to value. A terminal that is missing keeps the VI's own default (LabFlow leaves unwired optional terminals out).
- The request `id` is the call id, used by `abort`.

Success:

```json
{ "id": "r2", "ok": true, "result": { "outputs": { "settings out": { "gain": 15, "label": "ch0!" }, "doubled": [2, 4, 6] }, "error": { "status": false, "code": 0, "source": "" } } }
```

- `outputs`: every output terminal by name.
- `error`: the VI's own error out, if it has one, else `{ "status": false, "code": 0, "source": "" }`. A VI that ran and reported an error is still `ok: true`; LabFlow puts this cluster on the node's error out.

Failure (`ok: false`): the VI could not be found, loaded or run (code `not-found`, `bad-request`, `busy`, `internal`), or it was aborted (`aborted`).

How to run it (suggestion): Open VI Reference, set the control values by terminal name, and run it with an asynchronous call (Start Asynchronous Call, or Run VI with Wait Until Done false) so the TCP loop keeps serving `abort` and other requests.

### 5.2 `info`: a VI's connector

```json
{ "id": "r3", "op": "info", "vi": "C:\\tests\\scale.vi" }
```

```json
{ "id": "r3", "ok": true, "result": {
  "vi": "C:\\tests\\scale.vi",
  "inputs":  [ { "name": "settings", "type": { "k": "record", "fields": [ { "name": "gain", "type": { "k": "f64" } }, { "name": "label", "type": { "k": "string" } } ] }, "required": true },
               { "name": "counts", "type": { "k": "array", "of": { "k": "i32" } }, "required": false } ],
  "outputs": [ { "name": "settings out", "type": { "k": "record", "fields": [ ... ] } },
               { "name": "doubled", "type": { "k": "array", "of": { "k": "i32" } } } ]
} }
```

- One entry per connector pane terminal that is wired to a control (input) or an indicator (output), in connector pane order.
- `name`: the control or indicator label. Names must be unique within inputs and within outputs.
- `required`: true when the terminal's connection is set to Required.
- `type`: see section 7.
- LabFlow calls `info` at edit time and stores the answer in the node, so the node keeps its ports when the bridge is off.

### 5.3 `list`: browse a folder

```json
{ "id": "r4", "op": "list", "folder": "C:\\tests" }
```

```json
{ "id": "r4", "ok": true, "result": { "entries": [ { "name": "scale.vi", "kind": "vi" }, { "name": "sub", "kind": "folder" } ] } }
```

- `kind`: `vi` (also `.vit`, `.vim`), `folder`, or `other`. A missing folder is `not-found`.

### 5.4 `abort`: stop a running call

```json
{ "id": "r5", "op": "abort", "callId": "r2" }
```

- Stop the call (Abort VI on the asynchronous call's reference, or a stop flag the gateway checks).
- Reply `{ "id": "r5", "ok": true, "result": {} }` within 1 second. Abort is idempotent: an unknown or finished call id also gets `ok: true`.
- If the call's own reply has not been sent yet, send it as `ok: false` with code `aborted`. LabFlow does not wait for it.
- LabFlow sends `abort` when the user aborts the run and when a call passes its timeout.

## 6. Error codes

| code | When |
|---|---|
| `unauthorized` | Wrong token, or a request before `hello`. Close the connection after replying. |
| `bad-request` | The request is malformed (missing field, wrong type, a value that does not fit its terminal). |
| `not-found` | No VI or folder at that path. |
| `busy` | The gateway will not accept another call right now. |
| `aborted` | The call was aborted. |
| `unsupported` | Unknown `op`. |
| `internal` | Anything else. Put the LabVIEW error code in `lvCode` and its text in `message`. |

## 7. Types

`type` uses LabFlow's own type JSON (the `k` field):

| LabVIEW data type | Type JSON |
|---|---|
| DBL, SGL, EXT | `{ "k": "f64" }` |
| I32, I16, I8 | `{ "k": "i32" }` |
| U32, U16, U8 | `{ "k": "u32" }` |
| I64, U64 | `{ "k": "f64" }` (values above 2^53 lose precision; say so in the terminal's message if it matters) |
| Boolean | `{ "k": "bool" }` |
| String | `{ "k": "string" }` |
| Path | `{ "k": "path" }` |
| Timestamp | `{ "k": "time" }` |
| Enum or ring | `{ "k": "enum", "items": ["Off", "On"] }` |
| Array (any dimension) | `{ "k": "array", "of": <element> }`, nested once per dimension |
| Cluster | `{ "k": "record", "fields": [ { "name": <element label>, "type": <type> } ] }` (labels unique and non-empty) |
| Error cluster | `{ "k": "error" }` |
| Waveform (DBL) | `{ "k": "waveform" }` |
| Anything else (refnum, variant, class, complex, picture, ...) | `{ "k": "void", "lv": "<LabVIEW type name>" }` |

LabFlow reads any type it does not know as void. A void terminal cannot be wired in LabFlow; a required void input means the VI cannot be called from LabFlow.

## 8. Values

| Type | JSON value |
|---|---|
| f64 | A number. NaN and the infinities as the strings `"NaN"`, `"Infinity"`, `"-Infinity"`. |
| i32, u32 | An integer in range. |
| bool | `true` or `false`. |
| string | A string (UTF-8 on the wire; convert from and to the PC's code page). |
| path | A string, native to the gateway PC. |
| time | Milliseconds since 1970-01-01 UTC, a number. |
| enum | The item index (LabFlow also accepts the item text from the gateway). |
| array | A JSON array; arrays of arrays for more dimensions. |
| record | A JSON object keyed by field name. |
| error | `{ "status": bool, "code": integer, "source": string }` |
| waveform | `{ "t0": <time>, "dt": <seconds, number>, "y": [numbers] }` |
| void | `null` |

LabFlow checks every output against its type and puts a mismatch on the node's error out, naming the terminal.

## 9. Security

- Version 1 is plain TCP: the token and all data travel unencrypted. Use it on a trusted lab network, a VPN, or an SSH tunnel. TLS is a later protocol version.
- The gateway should only open VIs under folders the user lists in its config, and refuse others with `not-found`.
- The gateway should log every call (time, peer address, VI path, duration, ok or error).
- In LabFlow the `lv.call` node is treated like an instrument write, because the VI may drive real hardware on another machine.

## 10. Example session

```
> {"id":"r1","op":"hello","protocol":1,"client":"LabFlow","token":"9f3c..."}
< {"id":"r1","ok":true,"result":{"server":"LabFlow gateway 0.1","protocol":1}}
> {"id":"r2","op":"info","vi":"C:\\tests\\scale.vi"}
< {"id":"r2","ok":true,"result":{"vi":"C:\\tests\\scale.vi","inputs":[...],"outputs":[...]}}
> {"id":"r3","op":"call","vi":"C:\\tests\\slow.vi","inputs":{}}
> {"id":"r4","op":"abort","callId":"r3"}
< {"id":"r3","ok":false,"error":{"code":"aborted","message":"Aborted."}}
< {"id":"r4","ok":true,"result":{}}
```

## 11. Acceptance (manual, NOT RUN yet)

A tester runs the gateway on a Windows PC with LabVIEW and calls a DAQmx read VI from LabFlow on the Mac: right token connects, wrong token is refused, the read returns its values, and Abort stops a long read within 1 second.
