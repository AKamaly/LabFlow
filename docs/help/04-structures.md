# Structures

Structures wrap part of a diagram. LabFlow has four: For Loop, While Loop, Case and Sequence. Each one holds one or more frames, and the frame is a diagram of its own.

## For Loop

Runs its frame a set number of times. Wire a number to the count, or wire a list into an input tunnel set to step through it. Inside, the node `i` gives the pass number starting at 0.

## While Loop

Runs until the stop condition is true. It always runs once. Right-click the loop border and choose Continue if True to stop when the value is false instead.

## Case

Runs one frame, chosen by the selector. The selector can be true and false, a whole number, text or an enum. Use the arrows on the top edge to see another frame. Mark one frame as the default so values the other frames do not match still do something.

## Sequence

Runs its frames one after another, left to right, and passes values forward through tunnels.

## Tunnels and shift registers

- A tunnel carries a value across the border. Out of a loop it can keep the last value or collect every pass into a list. Into a loop it can step through a list.
- A shift register carries a value from one pass to the next. Wire a starting value on the outside. Read it at the start of the frame and write the new value at the end.
- Right-click a border to add either one.

The examples For Loop with a shift register, While Loop until a limit and State machine show each of these at work.
