# Reports

A report is built from nodes and saved as HTML or PDF. The pass and fail verdict comes from the numbers and limits you give it, not from anything typed by hand.

## Building a report

1. New Report starts one with a title.
2. Report Heading and Report Text add structure.
3. Report Measurement adds a named value with a unit and optional low and high limits. It gives back a pass flag.
4. Report Table adds rows of text.
5. Save Report writes the file and gives the overall pass.

Each node takes the report in and passes it out, so the wire sets the order.

## Where numbers come from

A measured value shown in a report comes from the values your run produced. Values from a `SIM::` instrument are marked Simulated. The overall verdict is a fail if any measurement fails.

## Other outputs

- File > Print to PDF (Cmd+P) prints the current panel.
- Excel reports use the workbook nodes, described in Data files.

The Limit check report example builds a one measurement report end to end.
