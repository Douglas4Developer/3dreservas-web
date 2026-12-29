import { supabase } from '../lib/supabase'

export type IdentityState = 'novo' | 'pendente' | 'aprovado' | 'recusado' | 'assinado'
export interface SigningLink {
  token: string
  contractId: string
  hash: string
}
export interface PendingReview {
  contract_id: string
  customer_name: string
  submitted_at: string
}
export interface ReviewDocument {
  state: IdentityState
  submission_id: string
  name: string
  document: string | null
  birth_date: string | null
  front: string | null
  back: string | null
}

async function call<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('O envio e a conferência de documentos exigem conexão com o Supabase.')
  const { data, error } = await supabase.rpc(name, params)
  if (error) throw new Error(error.message)
  return data as T
}

function linkParams(link: SigningLink) {
  return { p_token: link.token, p_contract_id: link.contractId, p_hash: link.hash }
}

export function identityStatus(link: SigningLink) {
  return call<IdentityState>('contract_identity_status', linkParams(link))
}

export function submitIdentity(
  link: SigningLink,
  birth: string,
  front: string,
  back: string,
  version: string,
) {
  return call<IdentityState>('submit_contract_identity', {
    ...linkParams(link),
    p_birth_date: birth,
    p_front: front,
    p_back: back,
    p_notice_version: version,
  })
}

export function listPendingReviews() {
  return call<PendingReview[]>('list_pending_contract_identities')
}

export function readIdentity(contractId: string) {
  return call<ReviewDocument>('read_contract_identity', { p_contract_id: contractId })
}

export function reviewIdentity(contractId: string, submissionId: string, approve: boolean) {
  return call<void>('review_contract_identity', {
    p_contract_id: contractId,
    p_submission_id: submissionId,
    p_approve: approve,
  })
}
