"""Hermes preflight: model wakes only for decisions or claims needing reconciliation."""
import json
from pult_queue import Client, read_config

try:
    print(json.dumps(Client(read_config()).gate(),ensure_ascii=False))
except Exception as error:
    # Wake the model to report the real outage, not an apparently empty queue.
    print(json.dumps({'wakeAgent':True,'queue_unavailable':True,'error_type':type(error).__name__}))
