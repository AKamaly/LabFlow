# Getting started

LabFlow is where you build test programs by drawing them. Every program has two surfaces. The Panel is the user interface. The Diagram is the code.

## Your first program

1. Choose File > New Program (Cmd+N).
2. Press Cmd+2 to open the Control Palette and add two Numeric controls and one Numeric indicator.
3. Press Cmd+E to switch to the Diagram. Each panel item has a terminal there.
4. Press Cmd+K, type "add", and press Return to place an Add node.
5. Drag from a control terminal to an input of Add. Drag from the output of Add to the indicator terminal.
6. Press Cmd+R to run. Change the controls and run again.

A node runs when all of its wired inputs have data. Nodes with no wire between them run in parallel.

## The screen

- The left sidebar shows the project: programs, instruments and dependencies.
- The center holds one tab per program, with a Panel, Diagram and Split toggle.
- The run toolbar sits above the canvas: Run, Run Continuously, Pause, Abort, Highlight Flow and the step buttons.
- The TestFlow Agent button in the top bar (Cmd+J) opens TestFlow in your browser. The bottom dock has Errors (Cmd+L), Probes and Log.
- The Inspector (Cmd+I) edits whatever is selected.

## Where to go next

- Tools > Examples opens working programs you can copy and change.
- Hover a node with Context Help open (Cmd+Shift+/) to see what it does and what its ports expect.
- Help > LabFlow Help searches these guides and the node reference.
