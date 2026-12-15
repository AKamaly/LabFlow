# Examples gallery

LabFlow ships 36 example programs. Open them from Tools > Examples…, or find copies in `~/Documents/LabFlow/Examples` after the first launch (Tools > Open Examples Folder). The originals are in [`examples/`](../examples). Programs that use instruments run on the simulated `SIM::` instruments, so none of them needs hardware. Swap the resource text for a real address to use a real instrument.

| Example | File | Tags | What it shows |
|---|---|---|---|
| Add two numbers | [`add-two-numbers.lfp`](../examples/add-two-numbers.lfp) | basics | Two number controls feed an Add node and the sum shows on an indicator. The smallest complete program. |
| Celsius to Fahrenheit | [`temperature-convert.lfp`](../examples/temperature-convert.lfp) | basics, math | Multiplies by 1.8 and adds 32. Shows constants on the diagram and a number indicator with a unit. |
| List statistics | [`list-statistics.lfp`](../examples/list-statistics.lfp) | basics, lists, math | A constant list of readings goes through Sum, Mean, Standard Deviation and Min and Max. |
| For Loop with a shift register | [`for-loop-sum.lfp`](../examples/for-loop-sum.lfp) | structures, loops | Adds 1 to N using a For Loop. The shift register carries the running total from one pass to the next. |
| While Loop until a limit | [`while-until-limit.lfp`](../examples/while-until-limit.lfp) | structures, loops | Counts up on every pass and stops when the count reaches the limit. Shows the stop condition and an input tunnel. |
| Case: pass or fail | [`case-pass-fail.lfp`](../examples/case-pass-fail.lfp) | structures, case | A comparison picks which frame of a Case runs. Each frame writes its own verdict text to an output tunnel. |
| State machine | [`state-machine.lfp`](../examples/state-machine.lfp) | structures, patterns, case | A While Loop carries the current state in a shift register. A Case picks what to do and writes the next state, until the Done state stops the loop. |
| Format a message | [`format-message.lfp`](../examples/format-message.lfp) | basics, text | Builds a sentence from a number using Format Text and joins it with a prefix. |
| Write and read a CSV file | [`csv-write-read.lfp`](../examples/csv-write-read.lfp) | files, data | Appends a header and a row to a CSV file, then reads the file back as a table of text. |
| Read a multimeter into a graph | [`dmm-chart.lfp`](../examples/dmm-chart.lfp) | instruments, simulated | Opens the simulated multimeter, takes 20 readings in a For Loop and plots them. Swap the resource text for a real address to use a real instrument. |
| Ramp a power supply and log to CSV | [`psu-ramp-csv.lfp`](../examples/psu-ramp-csv.lfp) | instruments, simulated, files | Steps the simulated supply from 0 to 3.5 V, reads the voltage back at each step and appends each pair to a CSV file. |
| Limit check report | [`limit-report.lfp`](../examples/limit-report.lfp) | reports, instruments | Checks one measurement against its limits, adds it to a report with a verdict, and saves the report as HTML. |
| Sine wave and statistics | [`sine-statistics.lfp`](../examples/sine-statistics.lfp) | signals, graphs | Generates a 50 Hz sine wave, shows it on a graph and reports its mean, RMS and peak to peak. |
| Spectrum of a tone | [`fft-spectrum.lfp`](../examples/fft-spectrum.lfp) | signals, graphs | Generates a 1 kHz tone and shows its FFT spectrum with a Hann window, next to the time trace. |
| Harmonic distortion of a tone | [`thd-measurement.lfp`](../examples/thd-measurement.lfp) | signals, analysis | Measures total harmonic distortion and the fundamental of a generated tone with the Harmonic Distortion node. |
| Smooth a noisy signal | [`moving-average.lfp`](../examples/moving-average.lfp) | signals, filters, graphs | A Moving Average smooths generated noise. Compare the raw and smoothed graphs, and change the window width in the node settings. |
| Find peaks in a signal | [`peak-finder.lfp`](../examples/peak-finder.lfp) | signals, analysis | Finds the peaks of a sine wave above a threshold and reports how many there are and where. |
| PID control of a simulated plant | [`pid-simulation.lfp`](../examples/pid-simulation.lfp) | control, simulation, loops | A PID node drives a first order plant for 100 steps. The graph shows the response settling on the setpoint, with no hardware. |
| Setpoint ramp and rate limit | [`setpoint-ramp.lfp`](../examples/setpoint-ramp.lfp) | control, math | Ramps a setpoint toward a target at a fixed rate and limits how quickly a value may change. |
| Write and read a data log | [`data-log.lfp`](../examples/data-log.lfp) | files, data | Writes a list of readings to a data log file, closes it, then reads the same channel back. |
| SQLite database | [`sqlite-database.lfp`](../examples/sqlite-database.lfp) | database, data | Creates a table in a SQLite file, inserts a row with bound parameters and reads the rows back. |
| Excel workbook report | [`excel-report.lfp`](../examples/excel-report.lfp) | reports, files | Opens a workbook, writes a header cell and a table of results, and saves it. |
| Find blobs in an image | [`image-blobs.lfp`](../examples/image-blobs.lfp) | images, vision | Grabs a frame from the simulated camera, thresholds it and counts the bright blobs. |
| Write a setting to a config file | [`config-file.lfp`](../examples/config-file.lfp) | files, data | Opens a config file, sets one value in a section, saves it and closes it. The session wire carries the order. |
| Produce, then consume | [`produce-then-consume.lfp`](../examples/produce-then-consume.lfp) | structures, patterns, loops | One loop produces a list of values, and a second loop steps through that list. Two stages of a pipeline with no queue needed. |
| Set PSU Voltage | [`set-psu-voltage.lfp`](../examples/set-psu-voltage.lfp) | instruments, subprograms | A subprogram the LDO Vout sweep calls: sets the supply voltage and current limit and turns the output on (VOLT, CURR, OUTP ON). |
| Read DMM Vout | [`read-dmm-vout.lfp`](../examples/read-dmm-vout.lfp) | instruments, subprograms | A subprogram the LDO Vout sweep calls: waits the settle time, then reads the DC voltage from the multimeter (MEAS:VOLT:DC?). |
| LDO Vout sweep | [`ldo-vout-sweep.lfp`](../examples/ldo-vout-sweep.lfp) | instruments, simulated, subprograms, graphs | Steps a simulated supply from 3.6 V to 5.5 V in 0.1 V steps (0.5 A limit, 50 ms settle), reads Vout at each step and checks it stays within 3.234 V to 3.366 V. Shows Vout against Vin, the worst Vout, line regulation in mV and a PASS light. Calls Set PSU Voltage and Read DMM Vout. |
| Event Structure: a button and a timeout | [`event-structure.lfp`](../examples/event-structure.lfp) | structures, events, patterns | A While Loop waits in an Event Structure. Every 100 ms with no event the timeout frame counts a tick, and Ticks shows the count live. Press Stop, or reach the limit, and the loop ends. |
| Producer and consumer with a queue | [`queue-producer-consumer.lfp`](../examples/queue-producer-consumer.lfp) | structures, patterns, queues, loops | A producer loop adds ten values to a queue while a consumer loop, running at the same time, takes them in order and sums them. The queue is closed at the end. |
| Classes: inheritance and a cast | [`sensor-classes.lfp`](../examples/sensor-classes.lfp) | classes, records | Makes a Thermocouple, a child of the Sensor class, sets its own and inherited fields, casts it to Sensor and computes offset + gain * 25. |
| Stored Value (functional global) | [`fgv-stored-value.lfp`](../examples/fgv-stored-value.lfp) | structures, subprograms, loops | The functional global that Functional global calls. Its shift register has nothing wired outside, so it keeps the value between calls. Set the program to Non-reentrant so all callers share it. |
| Functional global (action engine) | [`functional-global.lfp`](../examples/functional-global.lfp) | structures, subprograms, loops | Shares one value between call sites with a non-reentrant subprogram that keeps it in an uninitialized shift register. Stores 5, adds 2 three times (7, 9, 11) and reads 11 back. |
| TDMS data log | [`tdms-log.lfp`](../examples/tdms-log.lfp) | files, signals | Writes a 50 Hz sine to a TDMS file as a waveform channel with properties, then reads it back and lists the groups. |
| XML station file | [`xml-config.lfp`](../examples/xml-config.lfp) | files, text | Parses an XML station file, queries a limit and an address with paths, and builds XML from a record. |
| Report with a graph | [`report-graph.lfp`](../examples/report-graph.lfp) | reports, signals | Measures the peak of a tone, checks it against limits and saves an HTML report with the waveform drawn as a graph. |

The class example also needs the `sensor-classes/` folder beside it, which holds `Sensor.lfclass` and `Thermocouple.lfclass`.

New to LabFlow? Start with [Getting started](getting-started.md).
