import { WorkerEntrypoint } from 'cloudflare:workers';
import { authority } from './application-authority.mjs';
import handler from '../../apps/lythaus-admin-api/src/index.ts';
import { applicationEntry } from './application-entry.mjs';

export class OwnerAuthority extends WorkerEntrypoint {
  async administratorReport(assertion) {
    const {cutoff}=await authority(this.env).administrator(assertion);
    return {cutoff};
  }
  async authorize(service,version,assertion) {
    return authority(this.env).authorize(service,version,assertion);
  }
  async current(stamp,cutoff) {
    return authority(this.env).current(stamp,cutoff);
  }
  async reserve(stamp,cutoff,kind,digest) {
    return authority(this.env).reserve(stamp,cutoff,kind,digest);
  }
}
export default applicationEntry('admin',handler,authority,{admin:"pscale_api_llz7lfnin3rf",privacy:"pscale_api_vh7k6gc2ep8n"});
