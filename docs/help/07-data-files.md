# Data files

LabFlow reads and writes the plain formats test teams already use.

## Text and CSV

- Write Text File and Read Text File move whole files. Write Text has overwrite and append modes.
- Append CSV Row adds one row and can write a header the first time. Read CSV File gives a table of text.
- Build Path and Split Path put paths together and take them apart.

## Data logs

Open Data Log, Write to Data Log and Close Data Log store channels of numbers with units in one file. Read Data Log pulls a channel back, with a start and a count so large logs stay manageable.

## Config files

Open Config File, Get Config Value, Set Config Value and Save Config File read and write sections and keys, which suits station settings and limits.

## Databases

- Open Database takes `sqlite:///absolute/path.db`, a path relative to the program folder as `sqlite:relative.db`, or a `postgres://` address.
- Run SQL Statement and Run SQL Query take parameters as a list. Values are always bound, never pasted into the SQL.
- A password never goes in a program. It is kept in the Keychain under the connection alias.

## Workbooks and binary

Open Workbook, Write Cell, Write Table, Read Table and Save Workbook handle Excel files. Read Binary and Write Binary handle raw bytes with a chosen byte order.

Tools > Examples has a working program for each of these.
