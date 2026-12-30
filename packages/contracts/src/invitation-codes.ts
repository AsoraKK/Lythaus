// Private service contracts. No public endpoint accepts a recipient or returns a code.
export type InvitationTransition = 'check' | 'sent' | 'converted';

export interface InvitationAuthority {
  transition(id: string, email: string, action: InvitationTransition): Promise<boolean>;
}

export interface InvitationRequest {
  actorId: string;
  waitlistId: string;
  email: string;
  reasonCode: string;
  correlationId: string;
  idempotencyKey: string;
}

export interface InvitationAdmin {
  addContact?(input: Pick<InvitationRequest, 'actorId' | 'email' | 'correlationId'>): Promise<{ id: string }>;
  issue(input: InvitationRequest): Promise<{ id: string; deliveryState: string; verificationState: 'pending_verification' }>;
  states(ids: string[]): Promise<Record<string, string>>;
}

export const invitationId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
