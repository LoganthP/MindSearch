# History that lasts

## What was wrong in 1.1.0

| Problem | Cause |
|---|---|
| Reloading or leaving the page while an answer was written lost the answer for good | The answer lived in the connection to the browser and was saved only at the end. Closing the connection ended it |
| Going to another page and back to Search or Ask showed an empty page | The menu always led to the start of the page, not to where you were |
| "Answer again" lost the old answer if the new one failed | The old one was deleted first |
| The history could not say where was searched, or whether it worked | Neither was stored |
| A damaged database meant that everything was gone | There was no copy |

Searches and finished conversations themselves were in the database and did survive a restart.

## What is kept now

Everything is in `mindsearch.db`, on the volume `app-data`. The browser keeps only the width of the menu, the theme and the focus.

| | |
|---|---|
| Searches | Words, where (files, web, both), filters, service, number of results, first files found, time, and whether it finished, failed or was only half answered. A search of files and web is one entry |
| Conversations | Questions, answers, sources with passages, addresses and dates |
| Activity | Files opened, pages read, saved or opened, questions, runs, changes to collections |
| Yours | Saved searches with their filters, saved pages, watched topics, collections, favourites, tags |

**An answer belongs to the server.** It gets its place in the database when the question is asked, and is saved every second while it is written. Close the tab, and it goes on. Come back, and you see it being written or finished. If MindSearch itself is stopped, the answer is marked "MindSearch was closed while this answer was being written", keeps what there was, and offers to answer again.

**The menu** leads back to the search or conversation you left. Pressing it again goes to the start.

**Search history** (Activity, at the right) is grouped by day. It can be searched, limited to files or web, renamed, repeated with all its filters, and deleted one by one. Clearing everything asks first.

## Copies

Once a day, and before every update that changes the database, a complete copy is made in the data folder. The newest three are kept (Settings, Storage). "Back up" makes one now.

If the database cannot be opened at the start, the damaged file is put aside, MindSearch continues from the newest copy, and Settings says so.

When you delete history, conversations or the index, older copies that still contain them are deleted too.

## Update from 1.1.0

The update only adds columns and tables. Nothing is changed or removed, and a copy is made first. It was tested with a 1.1.0 container that held a collection, a favourite, a search, a conversation and a setting: after the update all were there, the files were not read again, and also after the container was killed and started once more.

To check it yourself: search, ask something, then run `docker compose restart` and look at Activity.

Turning the history off, or deleting it, works as before in Settings, Privacy. `docker compose down -v` deletes the volumes and with them everything.
