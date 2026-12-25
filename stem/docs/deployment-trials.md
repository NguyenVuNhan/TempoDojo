# Trying out automatic updates

What was checked, and what still has to be on the real machines. Fill in the last column, without keys, addresses or names of people.
Keep both scheduled tasks **off** until parts A to C are done, and use a copy of the songs until part D.

## Checked on a PC, December 2026

With throwaway data, Docker Desktop and stand-ins for GitHub and the AI:

- The worker from a release delivers a song to the NAS image from the same release.
- An upload that started before a switch finishes after it, and the session and older page files keep working.
- Going back after a failed start, switch or check; power cuts at each step; a full disk; two updates at once.
- The PC keeps its song through a lost answer, an update and a crash, and doesn't split it twice.
- One email text per failure, none for success, and no keys in it.
- The worker's release installs on Windows with its CUDA packages and starts.

The GitHub workflow itself, a real release, DSM and its email, the scheduled task on Windows, and real splitting after an update
were **not** tried.

## On the real machines

| | Trial | Expected | Date, builds, result |
|---|---|---|---|
| **A** | Push a change in `stem/` to `master` | Release `main-<number>` with two files, from the last job only | not run |
| A | Make a test fail on a branch and merge it | GitHub's email, no release, nothing changes on either machine | not run |
| **B** | `update.sh` by hand on the NAS with a copy of the songs | App opens at its address, `result 0` | not run |
| B | Memory (`docker stats`) with three people playing and a 300 MB upload | App under 300 MB | not run |
| B | The same during an update | Second version, Nginx and DSM fit. Put the measured need in `STEMAPP_PEAK_MB` | not run |
| B | Update while a phone plays, an upload runs and the PC splits | No gap, upload done, one song, still signed in | not run |
| B | `--rollback`, then the next build | Back without a gap, then forward | not run |
| B | Restart the NAS during an update | The last good version runs | not run |
| **C** | Install on the PC, restart it, don't sign in, add a song | It gets split. Otherwise install with `-AtLogon` | not run |
| C | Push while idle, and again during a song | Changes within 5 minutes plus download; after the song | not run |
| C | PC off for several builds | Goes straight to the newest | not run |
| **D** | Wrong GitHub token on each machine, for 35 minutes | One email for each machine, then silence | not run |
| D | Publish a build whose app doesn't start | Old version stays, one email | not run |
| D | Restore a backup into a new folder | Songs play | not run |
| D | Turn both tasks on with the real songs | Both on the newest build | not run |

If the NAS can't hold two versions at once, leave the task off and tell whoever maintains this: the design depends on it.
