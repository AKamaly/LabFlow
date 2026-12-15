# Debugging

## Errors list

If Run is disabled, open the Errors list (Cmd+L). Each line names the node and says what is wrong, such as a missing wire or a type that does not match. Click a line to select the node or wire.

## Highlight Flow

Turn on Highlight Flow (Cmd+Shift+H) and run. Values appear on wires as they move, and the run slows down so you can watch the order nodes fire.

## Probes

Right-click a wire and choose Probe. The Probes tab in the bottom dock shows the last value that crossed it. Use a probe when a result is wrong and you need to know which node first produced a bad value.

## Breakpoints and stepping

- Press Cmd+\ on a selected node to toggle a breakpoint. The run pauses just before that node.
- Step Over (F6) runs one node. Step Into (F7) goes inside a subprogram or structure. Step Out (F8) runs until the current frame finishes.
- Pause (Cmd+Alt+P) stops at the next node boundary, and Abort (Cmd+.) ends the run. Abort always returns quickly, even when an instrument has stopped answering.

## Log

Nodes can write lines to the Log tab. Instrument errors show here with the resource and the command that failed.
