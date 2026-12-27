# Indexing: what was wrong, and what changed

Each problem was first made to happen in version 1.1.0, with a script, and then again in 1.2.0. Each has a test in `backend/tests/test_reliability.py`.

## Found and fixed

| What happened in 1.1.0 | Cause | Now |
|---|---|---|
| After a crash or restart, a run said "0 files", and a second run appeared | The numbers were written only at the end | Progress is saved while working. The same run continues, and says how often it was continued |
| A folder that was empty for a moment (drive not mounted, Docker mount not ready) wiped its files from the index, and with them favourites and places in collections. In the test: 20 files and 5 places in a collection | "Not found" was taken as "deleted" | The folder itself is recognised by its device and number. If another, empty one is in its place, nothing is removed and the page says why. A real deletion is still noticed |
| A file moved from one library folder to another lost its favourite, tags and collections | Files were matched only inside one folder | Matched across folders. If the original of a copy goes, the copy inherits |
| A change that kept size and date was never found | Only size and date were compared | The time of the last change of the file entry is compared as well |
| An unexpected error (such as a full disk) was tried again every 2 seconds, without end, and wrote a new run each time | No pause between attempts | Waits 5 seconds, then 15, 45, up to 10 minutes. The page shows it, with "Try now" |
| A run in which files failed was called "completed" | One word for both | "Finished, some files had problems", with the step at which each failed |
| Vectors that got lost were not noticed, so files silently dropped out of search by meaning | Only a completely empty store was noticed | Compared at every start and once a day, and made again |
| Vectors of files that no longer exist stayed | Never compared | Removed |
| A file still being written was stored with a wrong fingerprint | Size and date were not looked at again after reading | Looked at before and after. If it changed, it is read a little later. Names of unfinished downloads are left alone |
| "Stop" was forgotten after a restart | Kept only in memory | Kept |

Speed was not a problem: time grew evenly with the number of files, up to the 4,000 that were tried.

## What a run does

```
look for files → compare → read → recognise text → understand → store → link
```

| Step | Kept safe by |
|---|---|
| Look, compare | Size, date and change time first; a fingerprint (SHA-256) only if one differs. Unchanged content is never read again, whatever its name or place |
| Read, recognise | Separate processes with limits. One that hangs or crashes costs one file, not the run |
| Store | One transaction per file. It is there completely or not at all |
| Understand | Vectors in batches. What is missing is found by comparing with the database, so a crash between the two stores heals by itself |

A file that is locked by another program is tried again at the next checks, up to twelve times. A file that cannot be read is listed with the reason and does not hold up the others.

Every run in **Recent runs** can be opened. It shows how many files were found, recognised as moved, not read again, read, and so on. These are counted as they happen.

## Health of the index

![Health of the index](images/1.2/index-health.webp)

Indexing, **Health of the index** compares the database, the word index and the vectors in ten points. **Repair** appears when something does not fit. It works on the index only: files, collections, favourites, history and conversations stay. MindSearch does this check by itself at the start and once a day.

## Speed now

On 2 processor cores, without a graphics card:

| | |
|---|---|
| 4,000 small text files, without models | 181 and 190 files a second in two runs. Version 1.1.0, measured in between: 222 and 235 |
| Linking what they have in common, afterwards | 13 s |
| Finding that none of them has changed | 0.25 s |
| The sample library, 109 files with text recognition and models | 26 and 28 s, as before |
| Most memory while reading the sample | 0.7 GB, and 0.5 GB for the readers |

Very small files are read about a fifth slower than before. That is the price of looking at each file again after reading it and of saving progress. For documents and pictures the difference disappears in the time it takes to understand them.

## Several folders in Docker

A container sees only the folders that are mounted into it. This is why version 1.1.0, as delivered, showed only the sample library. On Windows, double-click **`choose-folders.cmd`**: it asks for folders, mounts them read-only and restarts MindSearch, which adds them to the library. See [Installing](INSTALL.md#your-own-folders).

## Limits

- In Docker on Windows, changes are found by looking every two minutes, because Windows does not report them to containers.
- A file replaced by one with the same size, date and change time cannot be told apart without reading everything. "Rebuild its index" does that.
