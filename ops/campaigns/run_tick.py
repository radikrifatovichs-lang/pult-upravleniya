"""Installed Hermes entry; pinned release, no prompts or shell interpolation."""
import subprocess
import sys
from pathlib import Path
if __name__=='__main__':
    script=Path(__file__).resolve().parent/'current/ops/campaigns/bridge.py'
    result=subprocess.run([sys.executable,str(script),'tick'],check=False,timeout=900)
    raise SystemExit(result.returncode)
