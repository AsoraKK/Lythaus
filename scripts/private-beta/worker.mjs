import owner, { OwnerReports } from '../owner-check/public.mjs';
import { createAdmission } from './admission.mjs';
import { betaReader } from './reader.mjs';

export { OwnerReports };

const policy=JSON.parse(atob('LYTHAUS_PRIVATE_READER_POLICY_PLACEHOLDER'));
export default {
  fetch:createAdmission(policy,betaReader),
  queue:owner.queue,
  scheduled:owner.scheduled,
};
