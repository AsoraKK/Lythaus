import handler from '../../apps/lythaus-auth-acceptance-coordinator/src/index.ts';
import { applicationEntry } from './application-entry.mjs';

export default applicationEntry('coordinator',handler,env=>env.OWNER_AUTHORITY,{coordinator:"pscale_api_zz9u4vjqr8j6"});
