"""Options for starting other programs, on Windows and in the Linux container."""

import subprocess

# Ctrl+C in the window would otherwise stop them too, and look like a failed song.
OWN_GROUP: dict = (
    {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    if hasattr(subprocess, "CREATE_NEW_PROCESS_GROUP")
    else {"process_group": 0}
)
