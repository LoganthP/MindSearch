"""MindSearch: local-first semantic desktop search."""

import os

__version__ = "1.2.0"

# Libraries used here can report usage to their makers unless told not to.
# ONNX Runtime, for one, sends a description of the computer to Microsoft. This
# runs before any of them is imported, also in worker processes, and wins over
# whatever the environment says.
os.environ.update(ORT_DISABLE_TELEMETRY="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1")
