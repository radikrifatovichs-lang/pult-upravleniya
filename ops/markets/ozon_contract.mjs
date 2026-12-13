import {readFileSync} from 'node:fs';
import {ozonHash} from '../../supabase/functions/pult-markets/actions.mjs';
import {validateOzonAction} from '../../ozon-actions-model.mjs';
const {campaign,action}=JSON.parse(readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(action?validateOzonAction(campaign,action):await ozonHash(campaign)));
