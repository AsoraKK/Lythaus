import handler from '../../apps/lythaus-public-api/src/index.ts';
import { applicationEntry } from './application-entry.mjs';

export default applicationEntry('public',handler,env=>env.OWNER_AUTHORITY,{runtime:"pscale_api_ewk14m4mlqyx"});
