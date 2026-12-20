import { capacityLogins } from './new-core-physical-capacity-budget.mjs';

export const restrictedServices=Object.freeze(['public','admin','jobs','coordinator']);
export function checkRestrictedModule(index,js) {
  const roles=capacityLogins();
  const pins=[['runtime'],['admin','privacy'],['jobs','privacy'],['coordinator']][index];
  const markers=['restricted_background_fenced','owner_commit_uncertain','owner_commit_cutoff',
    'owner_unmanaged_connection','owner_primary_mismatch','owner_capacity_busy',
    ...pins.map(key=>roles[key]),index===1?'restricted-application/current.json':'OWNER_AUTHORITY'];
  const source=js.replaceAll("'",'"');
  if(!markers.every(key=>source.includes(key)) ||
    !source.includes('= applicationEntry("'+restrictedServices[index]+'",'))
    throw Error('restricted_bundle_'+index);
}
