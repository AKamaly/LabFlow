# Diagrams

The Diagram is the code. Nodes do the work, wires carry values between them, and constants hold fixed values.

## Placing nodes

- Cmd+K opens Quick Add. Type part of a name or an alias, such as "plus" for Add.
- Cmd+1 opens the Node Palette, grouped by category.
- Right-click an empty spot for constants, structures and paste.

## Wiring

- Drag from an output port to an input port. Ports that cannot accept the type are refused.
- Wire color shows the type: numbers, true and false, text, records, errors and sessions each have their own color. Lists draw thicker than single values.
- A dot on a wire means a number was widened to a bigger number type, for example an integer into a decimal.
- A dashed wire is broken. Edit > Remove Broken Wires (Cmd+B) deletes them all.
- Dropping a value onto an input that is already wired replaces the old wire.

## Keeping it tidy

- Edit > Clean Up Diagram (Cmd+Shift+U) re-spaces nodes and straightens wires.
- Select nodes and choose Create Subprogram from Selection (Cmd+Shift+M) to turn them into a reusable program.
- Cmd+F finds nodes by name.

## Errors

Nodes that can fail, such as file and instrument nodes, have an optional error input and an error output. Wire them in a line to make later steps skip when an earlier one fails, and show the error on an Error box indicator.
