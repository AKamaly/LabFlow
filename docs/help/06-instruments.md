# Instruments

LabFlow talks to instruments on your Mac with no vendor software. Open an instrument with the Open Instrument node, send it commands, read the replies, and close it.

## Resource text

- `TCPIP0::192.168.1.5::5025::SOCKET` for a LAN instrument that speaks over a raw socket.
- `USB0::0x0957::0x1755::MY12345678::INSTR` for a USB test and measurement device.
- `ASRL/dev/cu.usbserial-1410::INSTR` for a serial port. `ASRL3::INSTR` and `COM3` name port 3: COM3 on Windows, `/dev/ttyS2` on Linux, and the third port the instrument scan lists on a Mac.
- `GPIB0::5::INSTR`, `PXI...` and `VXI...` open through the VISA library from your instrument or interface vendor, when one is installed. Without one, the error says a VISA library is needed. Set the open node's backend to visa to open any resource through the VISA library.
- `SIM::DMM`, `SIM::PSU` and `SIM::SCOPE` for simulated instruments. They need no hardware, so use them to try a program first.

A resource control on the Panel lists project aliases and instruments that were discovered.

## The standard chain

1. Open Instrument takes the resource and gives a session.
2. Write, Read, Query and Query Number take the session in and pass it out. The wire carries the order, so each step waits for the last.
3. Close Instrument ends the session.

Query Number sends a command and reads the reply as a number, for example `MEAS:VOLT:DC?`.

## Serial settings

Open Serial Instrument opens a serial port with its baud rate, data bits (5 to 8), parity (none, odd, even, mark or space), stop bits (1, 1.5 or 2) and flow control (none, xon-xoff or rts-cts). Open Instrument uses 9600 baud, 8 data bits, no parity, 1 stop bit.

## Binary data

- Read Binary Block reads an IEEE 488.2 block (`#<n><length><data>` or `#0<data>`), the form scopes use for waveforms, and gives numbers of the element type you choose (u8, i8, u16, i16, i32, f32 or f64) in big or little endian order. Set its command to `CURVe?` or `WAV:DATA?` to ask and read in one step.
- Read Bytes reads exactly a number of bytes; a line feed inside the data does not end it.
- Write Bytes sends a list of bytes with no termination added.

`SIM::SCOPE` answers `CURVe?` (with `DAT:ENC RIB|RPB|ASCI` and `DAT:WID 1|2`) and `WAV:DATA?` (with `WAV:FORM ASC|BYTE|WORD` and `WAV:BYT MSBF|LSBF`), so you can try these nodes without hardware.

## Raw sockets

For devices and services that are not SCPI instruments, the TCP nodes (TCP Open Connection, TCP Listen, TCP Wait on Listener, TCP Write, TCP Read, TCP Close) and the UDP nodes (UDP Open, UDP Write, UDP Read, UDP Close) send and receive bytes with no framing.

## Instruments window

Tools > Instruments lists what LabFlow found over USB, serial and the network. Bluetooth ports and system consoles are left out; serial ports with no USB adapter behind them are listed last, under Other serial ports. Identify sends `*IDN?` and shows the reply. Put a name on a resource in the project to use the same alias in every program.

## Simulated results

Anything measured from a `SIM::` session is labelled Simulated in reports and indicator summaries. A report never presents a simulated number as a real one.
