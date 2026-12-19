import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

PATH=Path(__file__).resolve().parents[1]/'ops/approvals/pult_queue.py'
spec=importlib.util.spec_from_file_location('queue_client',PATH)
queue=importlib.util.module_from_spec(spec);spec.loader.exec_module(queue)

ID='00000000-0000-4000-8000-000000000001'
CARD={'item':{'id':ID,'content_hash':'a'*64,'content':{'details':[]}}}

class QueueTests(unittest.TestCase):
    def test_config_is_private_owned_and_does_not_accept_other_host(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'config.json'
            path.write_text(json.dumps({'url':queue.API_URL,'token':'x'*40}));path.chmod(0o600)
            self.assertEqual(queue.read_config(path)['url'],queue.API_URL)
            path.chmod(0o644)
            with self.assertRaises(ValueError):queue.read_config(path)
            path.chmod(0o600)
            path.write_text(json.dumps({'url':'https://other.example','token':'x'*40}))
            with self.assertRaises(ValueError):queue.read_config(path)

    def test_claim_attempt_is_created_exclusively_before_network_and_not_retried(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls=[]
            def lost(body):
                if body is None:return CARD
                calls.append(body)
                raise TimeoutError('no receipt')
            client=queue.Client({'url':queue.API_URL,'token':'x'*40},Path(tmp),transport=lost)
            with self.assertRaises(TimeoutError):client.claim('00000000-0000-4000-8000-000000000001','a'*64)
            with self.assertRaises(ValueError):client.claim('00000000-0000-4000-8000-000000000001','a'*64)
            self.assertEqual(len(calls),1)
            self.assertEqual(json.loads(next(Path(tmp).glob('*.json')).read_text())['outcome'],'unknown')

    def test_failed_claim_never_becomes_execution_permission(self):
        with tempfile.TemporaryDirectory() as tmp:
            client=queue.Client({'url':queue.API_URL,'token':'x'*40},Path(tmp),transport=lambda body: CARD if body is None else {'error':'claim_conflict'})
            with self.assertRaises(ValueError):client.claim('00000000-0000-4000-8000-000000000001','a'*64)

    def test_finish_uses_persisted_exact_claim(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls=[]
            def transport(body):
                if body is None:return CARD
                calls.append(body)
                return {'item':{'id':body['id'],'content_hash':body['content_hash'],
                    'status':'executing' if body['operation']=='claim' else body['status']}}
            client=queue.Client({'url':queue.API_URL,'token':'x'*40},Path(tmp),transport=transport)
            client.claim('00000000-0000-4000-8000-000000000001','a'*64)
            client.finish('00000000-0000-4000-8000-000000000001','needs_review','Ответ внешнего API потерян')
            self.assertEqual(calls[0]['claim_id'],calls[1]['claim_id'])
            self.assertEqual(calls[1]['status'],'needs_review')

    def test_gate_wakes_only_for_new_authorized_work_or_stale_claim(self):
        now=datetime.now(timezone.utc)
        def row(status,expires=1,started=0):
            return {'id':status,'status':status,'expires_at':(now+timedelta(hours=expires)).isoformat(),
                'started_at':(now-timedelta(hours=started)).isoformat()}
        self.assertFalse(queue.work_state([row('pending'),row('rejected')],now)['wakeAgent'])
        expired=queue.work_state([row('pending',-1),row('approved',-1)],now)
        self.assertTrue(expired['wakeAgent']);self.assertEqual(expired['expired_ids'],['pending','approved'])
        self.assertTrue(queue.work_state([row('approved')],now)['wakeAgent'])
        self.assertTrue(queue.work_state([row('changes_requested',-1)],now)['wakeAgent'])
        result=queue.work_state([row('executing',started=1)],now)
        self.assertEqual(result['stale_claims'],['executing'])
        self.assertTrue(result['wakeAgent'])

    def test_gate_transport_is_versioned_and_preserves_existing_wake_rules(self):
        now=datetime(2026,12,19,tzinfo=timezone.utc)
        cases=[('pending',-1,0),('pending',1,0),('approved',1,0),
            ('approved',-1,0),('changes_requested',-1,0),('executing',1,31),('revising',1,31),('revising',1,30)]
        rows=[{'id':str(queue.uuid.UUID(int=i+1,version=4)),'status':status,'owner':'hermes',
            'expires_at':(now+timedelta(hours=expires)).isoformat(),
            'started_at':(now-timedelta(minutes=started)).isoformat()} for i,(status,expires,started) in enumerate(cases)]
        client=queue.Client({'url':queue.API_URL,'token':'x'*40})
        result={'mode':'gate-v1','complete':True,'total':len(rows),'items':rows}
        with patch.object(client,'request',return_value=result) as request:
            self.assertEqual(client.gate(now),queue.work_state(rows,now))
            request.assert_called_once_with(query='mode=gate-v1')

    def test_old_or_incomplete_gate_response_is_not_an_empty_work_queue(self):
        client=queue.Client({'url':queue.API_URL,'token':'x'*40})
        for result in ({'history_limit':200,'items':[]},
                {'mode':'gate-v1','complete':False,'total':0,'items':[]},
                {'mode':'gate-v1','complete':True,'total':1,'items':[]},
                {'mode':'gate-v1','complete':True,'total':False,'items':[]}):
            with patch.object(client,'request',return_value=result), self.assertRaises(ValueError):
                client.gate()

    def test_card_get_loads_only_exact_id_without_claiming(self):
        client=queue.Client({'url':queue.API_URL,'token':'x'*40})
        identifier='00000000-0000-4000-8000-000000000001'
        response={'item':{'id':identifier,'status':'approved'}}
        with patch.object(client,'request',return_value=response) as request:
            self.assertEqual(client.get(identifier),response)
            request.assert_called_once_with(query='item='+identifier)

    def test_publish_requires_exact_scope_and_builds_stable_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            calls=[]
            client=queue.Client({'url':queue.API_URL,'token':'x'*40},Path(tmp),transport=lambda body:calls.append(body) or {'item':{'id':'test'}})
            with self.assertRaises(ValueError):client.publish({'source_key':'other:1','content':{'title':'missing action'}})
            result=client.publish({'source_key':'other:1','content':{'title':'Example','category':'other','summary':'Test','action':'Prepare exact report'}})
            self.assertEqual(calls[0]['source_key'],'other:1');self.assertIn('#approvals/test',result['url'])

    def test_codex_never_wakes_hermes_and_full_list_is_preserved(self):
        client=queue.Client({})
        now=datetime(2026,12,19,tzinfo=timezone.utc)
        rows=[dict(id=str(queue.uuid.UUID(int=i+1,version=4)),owner='codex',status=status,
                   started_at=(now-timedelta(hours=1)).isoformat(),
                   expires_at=(now+timedelta(hours=hours)).isoformat())
              for i,(status,hours) in enumerate([('pending',-1),('approved',1),('approved',-1),
                  ('changes_requested',-1),('executing',1),('revising',1)])]
        result=dict(mode='gate-v1',complete=True,total=len(rows),items=rows)
        with patch.object(client,'request',return_value=result):
            self.assertEqual(client.gate(now),queue.work_state([],now))
        full=[dict(content={'details':[{'label':'Codex thread'}]},**{k:v for k,v in r.items() if k!='owner'}) for r in rows]
        self.assertEqual(queue.work_state(full,now),queue.work_state([],now))
        with patch.object(client,'request',side_effect=lambda **k:dict(items=full)):
            self.assertEqual(client.list(True)['items'],[])
            self.assertEqual(client.list()['items'],full)

    def test_empty_invalid_owner_duplicate_stale_time_and_timeout(self):
        client=queue.Client({})
        row=dict(id=ID,owner='hermes',status='pending',expires_at='2026-01-01T00:00:00Z',started_at=None)
        empty=dict(mode='gate-v1',complete=True,total=0,items=[])
        with patch.object(client,'request',return_value=empty):
            self.assertFalse(client.gate()['wakeAgent'])
        for rows in [[dict(row,owner=None)],[dict(row,owner='unknown')],[row,row],
                     [dict(row,status='executing')],[dict(row,expires_at='invalid')]]:
            with patch.object(client,'request',return_value=dict(empty,total=len(rows),items=rows)), self.assertRaises(ValueError):
                client.gate()
        import contextlib,io,runpy,sys
        output=io.StringIO()
        with patch.dict(sys.modules,{'pult_queue':queue}),patch.object(queue,'read_config',return_value={}),patch.object(queue.Client,'request',side_effect=TimeoutError),contextlib.redirect_stdout(output):
            runpy.run_path(str(PATH.with_name('gate.py')))
        self.assertEqual(json.loads(output.getvalue()),dict(wakeAgent=True,queue_unavailable=True,error_type='TimeoutError'))

    def test_exact_preflight_version_and_gateway_claim_compatibility(self):
        with tempfile.TemporaryDirectory() as tmp:
            client=queue.Client({},Path(tmp))
            codex=dict(CARD['item'],content={'details':[{'label':'Codex thread'}]})
            for item in [codex,dict(CARD['item'],content_hash='b'*64),dict(CARD['item'],id='wrong')]:
                with patch.object(client,'request',return_value={'item':item}) as req,self.assertRaises(ValueError):
                    client.claim(ID,'a'*64)
                req.assert_called_once_with(query='item='+ID)
                self.assertEqual(list(Path(tmp).iterdir()),[])
            with patch.object(client,'request',return_value={'item':dict(codex,status='executing')}) as req:
                client.claim(ID,'a'*64,True)
                self.assertEqual(req.call_count,1)
                self.assertEqual(req.call_args.args[0]['operation'],'claim')
                with self.assertRaises(ValueError):client.claim(ID,'a'*64,True)
                self.assertEqual(req.call_count,1)

if __name__=='__main__':unittest.main()
