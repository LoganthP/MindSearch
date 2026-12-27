# Audit of version 1.0.0

What was found when the version in this folder was run and tested on 26 December 2026, before anything was changed, and what became of each point in 1.1.0. Every page was opened at several sizes, and the controls were tried in a real browser against the real server.

Tests before the change: backend 202 passed and 1 skipped, interface units 18 passed, browser tests 29 passed. The faults below are ones those tests did not notice.

## Faults

| Found | Effect | Now |
|---|---|---|
| The library that runs the models (ONNX Runtime) has its own usage reports, and they were on | A description of the computer (system, processor, memory, a device number, library version) was queued for a Microsoft address, although the documents said "no telemetry". The report that was inspected held nothing from any file. No report was seen leaving in the test environment, but on an ordinary computer it may have | Switched off in the program and in the image. A test fails if it comes back |
| Searching for one general word such as "notes", "document" or "my files" | Nothing found, although file names contain it | Finds them |
| Deleting all search history or all activity | Happened at once, without a question | Asks first |
| Pressing a source number while an answer was still being written | Nothing happened | Opens the source |
| A request that failed | Several lists showed grey placeholders for ever | Says what went wrong and offers to try again |
| Text said that results can be dragged to a collection | They could not | They can, and a tray of collections appears while dragging |
| "Deleted after an hour" on example pictures | Fixed text, whatever the setting said | Follows the setting |
| Spreadsheets | Were said to have "1 page" | "1 sheet" |
| Settings | No sections for appearance, search, storage and advanced options | Ten sections |
| Recorded activity | Changes to collections were missing | Recorded, if recording activity is on |

## Looks and layout

| Found | Now |
|---|---|
| Every page was a narrow column in the middle, with wide empty margins on a normal screen | Pages use the width there is |
| The first page showed a field and two lists of names. No picture of any file | Real previews of recent files, connections found between files, history, topics and collections |
| Ten pages behind six links. Timeline, visual search and the graph were inside a menu | Every page is one click away in a side bar in three groups |
| No breadcrumbs. Page actions were in a different place on each page | One bar on top: where you are, what you are limited to, and what you can do here |
| File lists were mostly text | Thumbnails for pictures, PDF and Word pages, tables, slides and code |
| Cards were large for what they held, and gaps differed from page to page | One spacing scale, with a compact and a roomy setting |
| Graphite and white with little colour | Midnight surfaces with cyan, blue and violet, each with a fixed meaning |

## Knowledge graph

| Found | Now |
|---|---|
| Flat only | A real 3D space beside the 2D view, which was kept |
| No way to ask how two things are connected | Path finder, with the evidence for each step |
| Several items could be selected, but not compared | Comparison of what is shared and what is not |
| Topics could be coloured, projects could not be grouped | Grouping by topic or by project |
| Empty without WebGL | A plain 2D drawing takes over and says why |

## Checked and in order

Pausing, resuming, stopping, retrying and rebuilding the index; collection actions; opening the right page from a source; stored settings; path and origin checks of the server; no write access to the library. These were kept as they were and tested again afterwards.
