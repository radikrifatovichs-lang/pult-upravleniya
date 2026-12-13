"""Preview by default. --apply is for separately approved activation only."""
import argparse,hashlib,json,os,pwd,shutil,subprocess
from pathlib import Path
SOURCE=Path(__file__).resolve().parents[2]
TARGET=Path('/var/lib/hermes/.hermes/scripts/pult-campaigns')
CLI='/var/lib/hermes/.local/bin/hermes'
FILES=('campaigns-model.mjs','campaigns-clusters.mjs','supabase/functions/pult-campaigns/core.mjs','ops/campaigns/bridge.py','ops/campaigns/clusters.py','ops/campaigns/engine.mjs','ozon-actions-model.mjs','supabase/functions/pult-markets/actions.mjs','ops/markets/ozon_actions.py','ops/markets/ozon_contract.mjs','ops/campaigns/positions.py','ops/campaigns/write_access.py')
TAG='[PULT-CAMPAIGNS-V1]'
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--apply',action='store_true');args=parser.parse_args()
    digest=hashlib.sha256()
    for file in FILES:digest.update(file.encode());digest.update((SOURCE/file).read_bytes())
    release=TARGET/('release-'+digest.hexdigest()[:16])
    print(json.dumps({'release':str(release),'files':list(FILES),'schedule':'*/5 * * * *','script':'pult-campaigns/run_tick.py','new_job_only':True,'applied':args.apply},ensure_ascii=False))
    if not args.apply:return
    if pwd.getpwuid(os.getuid()).pw_name!='hermes':raise ValueError('Run approved apply as hermes')
    # Import the reviewed client; it owns credential validation, never print the config.
    import importlib.util
    spec=importlib.util.spec_from_file_location('campaign_bridge',SOURCE/'ops/campaigns/bridge.py');bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)
    bridge.Queue().request() # connection check before installing or scheduling
    jobs=json.loads(Path('/var/lib/hermes/.hermes/cron/jobs.json').read_text())['jobs']
    if any(TAG in (j.get('prompt') or '') for j in jobs):raise ValueError('Existing campaign job: review exact update separately')
    release.mkdir(parents=True,exist_ok=False,mode=0o700)
    for file in FILES:
        dest=release/file;dest.parent.mkdir(parents=True,exist_ok=True,mode=0o700);shutil.copyfile(SOURCE/file,dest)
    # A private release is independent of later Syncthing changes to source.
    if (TARGET/'current').exists() or (TARGET/'current').is_symlink():raise ValueError('Existing release pointer requires review')
    (TARGET/'current').symlink_to(release.name,target_is_directory=True)
    wrapper=TARGET/'run_tick.py'
    if wrapper.exists():raise ValueError('Existing entry requires review')
    shutil.copyfile(SOURCE/'ops/campaigns/run_tick.py',wrapper)
    subprocess.run([CLI,'cron','create','*/5 * * * *',TAG+' Закрытая очередь кампаний; только скрипт, без сообщений.','--name','Пульт — кампании WB','--script','pult-campaigns/run_tick.py','--no-agent','--deliver','local','--failure-deliver','local','--timezone','Asia/Yekaterinburg','--workdir','/srv/workspace','--paused','--paused-reason','Проверка подключения до включения'],check=True)
    print('Создано приостановленное задание. До проверенного чтения и resume не запускается.')
if __name__=='__main__':main()
