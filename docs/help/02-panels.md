# Panels

The Panel is what an operator sees. It is made of controls, which feed values into the program, and indicators, which show results.

## Adding items

- Press Cmd+2 for the Control Palette and click or drag an item onto the panel.
- Items snap to an 8 px grid. Drag a corner to resize.
- Every item gets a terminal on the Diagram when you add it. Deleting the item deletes the terminal and its wires.

## Control kinds

- Numbers: numeric, slider and gauge. Numeric has min, max, step, a printf style format and a unit.
- True and false: toggle, button and LED. A button set to latch goes back to false after each read.
- Text: a single line, a text area, an enum list, a file path and an instrument resource.
- Data: table, array and record.
- Plots: chart appends each new value up to its history length, while graph and xy graph replace what they show on every write.
- Others: error box shows an error value, label is decoration, image shows a picture.

## Labels, defaults and types

- Double-click a label to rename it. The Inspector (Cmd+I) edits the label text, whether it shows, and the kind-specific properties.
- Edit > Make Current Values Default stores what the controls show now as the value they start with.
- Changing a control to a type that a wire cannot carry turns that wire broken. Nothing is silently converted, and Run stays off until you fix it.

## Connector

A program can be used as a Subprogram node inside another program. Its connector lists which controls become inputs and which indicators become outputs. Set the order in the Inspector with nothing selected.
