# The camera that stuck to an item

## What you saw

After clicking an item in the 3D graph, it seemed glued to the camera: it followed the pointer, or stayed in the middle while the view turned, even after deselecting it.

## Why

Four separate faults looked like one. All were reproduced in version 1.1.0 with a real mouse in a real browser before anything was changed.

| | Fault | Measured |
|---|---|---|
| 1 | **A click counted as a drag.** Four pixels of movement were enough, and few hands are stiller than that. The item was moved, was not selected, and was fixed in place for good | Moved by 2.7 units and stayed pinned |
| 2 | **The release was missed.** The scene listened for it on the drawing only. If something else lay under the pointer at that moment, such as the inspector sliding in, a label, or the edge of the window, the scene believed the button was still pressed. The item then followed the pointer, and turning was switched off, also after deselecting | Moved by 114 units with no button pressed |
| 3 | **The turning point stayed on the item.** After going to an item, the camera went on turning around it for ever, so it stood still in the middle while everything else moved | |
| 4 | **The drawing changed its size.** Selecting opened the inspector beside the drawing, which became narrower, so that the picture jumped | |

Two more things added to the impression: documents always faced the camera completely, and a dragged item was pinned without any way to unpin it.

## What changed

Four things that were mixed up are now separate:

| | Starts | Ends | Moves the camera | Moves the item |
|---|---|---|---|---|
| **Select** | Click | `Esc`, "Clear selection", click on an empty place, another item | No | No |
| **Drag** | Pressing an item and moving 9 pixels, or 14 with a finger | Letting go anywhere, leaving the window, another program | No | Only while the button is pressed |
| **Pin** | Only the pin button or `X` | Unpin, "Unpin 1 item". Not by deselecting | No | No |
| **Focus** | Only the focus button, `C` or a double-click | "Stop focusing", `Esc`, moving the view sideways, deselecting | Yes | No |

- The pointer is caught by the drawing when an item is pressed, so the release always arrives. As a second safeguard, a movement without a pressed button ends the drag, and so do switching windows and hiding the page.
- After a drag the item stays where it was put, but is not fixed.
- When a focus ends, the turning point moves along the line of sight, away from the item. Nothing on the screen moves, but the item is free. This also happens after a click in a list, which only brings the item into view.
- The inspector lies over the drawing, which keeps its size.
- Documents turn towards you but stay upright in the room.
- Leaving the page ends every drag, flight and focus and releases the listeners. Switching to 2D and back keeps selection and pins, because you chose them, and ends the focus.

The places of items are changed by the layout, by dragging and by "Arrange". The camera code cannot change them.

## Tests

`frontend/e2e/graph.spec.ts` drives the graph with a real mouse and reads the real positions in the scene. After each step it also turns, moves and zooms, and checks that the camera obeys and that no item moved by more than a thousandth.

| | Case | |
|---|---|---|
| 1 to 6 | Select. Turn, move, zoom. The item keeps its place in space and moves on the screen like all others | Passed |
| 7 to 9 | Deselect. Turn and move again | Passed |
| 10 to 12 | Select another. Deselect by an empty place. Clear selection button | Passed |
| 13 | Drag an item and let go | Passed |
| 14 | Pin, deselect, arrange again, unpin | Passed |
| 15 | Focus, stop, stop in mid-flight, end by deselecting | Passed |
| 16 | 3D, 2D, 3D | Passed |
| 17, 18 | Another page and back: no old selection, no lock | Passed |
| | A click with an unsteady hand | Passed |
| | Letting go over something else, and losing the window | Passed |
| | A finger instead of a mouse; the constellation; the presentation | Passed |

The tests ran in Chrome on Linux with software drawing. They were not run on Windows or with a graphics card.
