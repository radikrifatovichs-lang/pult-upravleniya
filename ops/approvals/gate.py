"""Hermes preflight: model wakes only for decisions or claims needing reconciliation."""
import json
from pult_queue import Client, read_config, work_state

try:
    print(json.dumps(work_state(Client(read_config()).list()['items']),ensure_ascii=False))
except Exception as error:
    # Wake the model to report the real outage, not an apparently empty queue.
    print(json.dumps({'wakeAgent':True,'queue_unavailable':True,'error_type':type(error).__name__}))
