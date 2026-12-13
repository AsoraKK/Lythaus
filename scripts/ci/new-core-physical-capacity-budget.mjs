import transition from '../../infrastructure/cloudflare/production-database-transition.json' with {type:'json'};

export const poolLimits = Object.freeze({isolated:10,admin:5,runtime:5,jobs:5,privacy:5,coordinator:5});
export const originSessions = Object.values(poolLimits).reduce((sum,limit)=>sum+limit,0);
export const workloadSessions = originSessions + 5;
export const ordinarySlots = workloadSessions + 3;
export const maxConnections = ordinarySlots + 3;
export const coordinatorPin = transition.destination.authAcceptanceCoordinator;

export function capacityLogins(pin = coordinatorPin) {
  const logins = {isolated:'pscale_api_1rggg2c6gwtc',admin:'pscale_api_llz7lfnin3rf',
    runtime:'pscale_api_ewk14m4mlqyx',jobs:'pscale_api_hmrt4jathnoj',privacy:'pscale_api_vh7k6gc2ep8n'};
  const id = pin?.managedRoleId;
  if (typeof id !== 'string' || !/^[a-z0-9]{12}$/.test(id) || Object.values(logins).includes('pscale_api_'+id)) {
    throw Error('coordinator_role_unpinned');
  }
  return {...logins,coordinator:'pscale_api_'+id};
}
