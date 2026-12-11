import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

DIRECTORY=Path(__file__).resolve().parents[1]/'ops/approvals'
sys.path.insert(0,str(DIRECTORY))
spec=importlib.util.spec_from_file_location('install_approvals',DIRECTORY/'install.py')
installer=importlib.util.module_from_spec(spec);spec.loader.exec_module(installer)

class InstallTests(unittest.TestCase):
    def test_apply_requires_owner_rule_before_reading_secrets_or_editing_jobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'AGENTS.md').write_text('Original rules\n')
            rows=[{'id':i,'prompt':'Existing instruction'} for i in installer.PRODUCERS]
            with patch.object(installer,'ROOT',root),patch.object(installer,'jobs',return_value=rows), \
                 patch.object(installer,'cli') as cli,patch.object(installer,'read_config') as config, \
                 patch.object(sys,'argv',['install.py','--apply']),contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaises(ValueError):installer.main()
            cli.assert_not_called();config.assert_not_called()

    def test_plan_has_no_mutations_or_secret_reads(self):
        rows=[{'id':i,'prompt':'Existing instruction'} for i in installer.PRODUCERS]
        with patch.object(installer,'jobs',return_value=rows),patch.object(installer,'cli') as cli, \
             patch.object(installer,'read_config') as config,patch.object(sys,'argv',['install.py']),contextlib.redirect_stdout(io.StringIO()):
            installer.main()
        cli.assert_not_called();config.assert_not_called()

    def test_apply_is_idempotent_and_preserves_old_instructions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'AGENTS.md').write_text('Original rules\n'+installer.TAG+'\n')
            rows=[{'id':i,'prompt':'Original '+i,'enabled':True,'schedule':'unchanged'} for i in installer.PRODUCERS]
            calls=[]
            def cli(*args):
                calls.append(args)
                if args[0]=='create':rows.append({'id':'consumer','prompt':args[2],'enabled':False})
                elif args[0]=='edit':next(r for r in rows if r['id']==args[1])['prompt']=args[3]
                elif args[0]=='resume':next(r for r in rows if r['id']==args[1])['enabled']=True
                return ''
            with patch.object(installer,'ROOT',root),patch.object(installer,'STATE',root/'state'),patch.object(installer,'SCRIPTS',root/'scripts'), \
                 patch.object(installer,'jobs',side_effect=lambda:rows),patch.object(installer,'cli',side_effect=cli), \
                 patch.object(installer,'read_config',return_value={}),patch.object(installer,'Client') as client, \
                 patch.object(sys,'argv',['install.py','--apply']),contextlib.redirect_stdout(io.StringIO()):
                client.return_value.list.return_value={'items':[]}
                installer.main();installer.main()
            self.assertEqual(len([c for c in calls if c[0]=='create']),1)
            self.assertEqual(len([c for c in calls if c[0]=='edit']),3)
            self.assertEqual((root/'AGENTS.md').read_text().count(installer.TAG),1)
            for row in rows[:3]:
                self.assertIn('Original '+row['id'],row['prompt']);self.assertEqual(row['schedule'],'unchanged')

if __name__=='__main__':unittest.main()
