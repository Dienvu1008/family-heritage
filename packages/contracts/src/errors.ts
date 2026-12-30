/** Every error code the API can return in `{ error, message }`. Clients map codes to localized text. */
export const ERROR_CODES = [
  'already_linked', 'already_requested', 'approve_requires_proposed', 'bad_request', 'conflict', 'csrf_check_failed',
  'death_date_not_exact', 'duplicate_relationship', 'email_mismatch', 'email_not_verified', 'email_taken', 'empty_upload',
  'expiry_in_past', 'forbidden', 'illegal_transition', 'incomplete_coordinates', 'internal_error', 'invalid_credentials',
  'invalid_date', 'invalid_from', 'invalid_subtype', 'invitation_closed', 'invitation_declined', 'invitation_expired',
  'invitation_not_found', 'invitation_revoked', 'invitation_used', 'inviter_lost_authority', 'last_clan_admin',
  'media_not_found', 'no_official_death_date', 'not_found', 'person_is_private', 'personal_media_cannot_be_shared_source',
  'private_person_in_relationship', 'rate_limited', 'relationship_conflict', 'relationship_cycle',
  'relocation_target_requires_relocation', 'reset_token_invalid', 'self_relationship', 'self_relocation',
  'shared_note_requires_person', 'too_many_biological_parents', 'unauthenticated', 'unknown_branch', 'unknown_source',
  'unsupported_media_type', 'validation_failed', 'verification_token_invalid', 'verified_account_not_found',
  'client_upgrade_required', 'mfa_challenge_invalid', 'invalid_mfa_code', 'mfa_step_up_required', 'mfa_required_by_clan',
  'mfa_not_enabled', 'mfa_already_enabled', 'mfa_needed_to_require', 'invalid_password',
  'storage_unavailable', 'storage_quota_exceeded', 'deletion_blocked', 'deletion_already_requested',
  'gedcom_unsupported_encoding', 'gedcom_not_gedcom', 'gedcom_too_large', 'invalid_merge_target', 'snapshot_too_large',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: ErrorCode;
  message?: string;
  /** Present for validation_failed. */
  issues?: Array<{ path: Array<string | number>; message: string }>;
}
