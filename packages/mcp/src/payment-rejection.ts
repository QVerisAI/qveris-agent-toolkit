/** Accept only the documented pre-dispatch Execute rejection shape. */
export function isPreDispatchPaymentRejection(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const d = value as Record<string, unknown>;
  const allowed = new Set([
    'execution_id',
    'result',
    'success',
    'error_code',
    'reason_code',
    'error_message',
    'dispatch',
    'outcome_certainty',
    'execution_time',
    'remaining_credits',
    'status',
    'status_code',
    'message',
    'data',
  ]);
  if (!Object.keys(d).every((key) => allowed.has(key))) return false;
  if (d.data !== undefined) {
    if (
      d.error_code !== 'insufficient_credits' ||
      d.status !== 'failure' ||
      (d.status_code !== -1 && d.status_code !== 500) ||
      !d.data ||
      typeof d.data !== 'object' ||
      Array.isArray(d.data)
    )
      return false;
    const nested = d.data as Record<string, unknown>;
    if (
      nested.remaining_credits !== undefined &&
      d.remaining_credits !== undefined &&
      nested.remaining_credits !== d.remaining_credits
    )
      return false;
    const modalFields = new Set([
      'reason',
      'outcome_certainty',
      'guidance',
      'guidance_key',
      'guidance_params',
      'prompt_variant',
      'remaining_credits',
      'requested_credits',
      'shortfall_credits',
      'recommended_topup_credits',
      'recommended_topup_amount_cents',
      'recommended_topup_amount_display',
      'recommended_topup_currency',
      'has_saved_payment_method',
      'auto_recharge_eligible',
    ]);
    if (
      !Object.keys(nested).every((key) => modalFields.has(key)) ||
      nested.reason !== 'insufficient_credits' ||
      nested.outcome_certainty !== 'not_executed' ||
      (nested.prompt_variant !== undefined && nested.prompt_variant !== 'insufficient_credits')
    )
      return false;
    if (
      nested.guidance_params !== undefined &&
      (!nested.guidance_params ||
        typeof nested.guidance_params !== 'object' ||
        Array.isArray(nested.guidance_params) ||
        Object.keys(nested.guidance_params).length !== 0)
    )
      return false;
    for (const [key, value] of Object.entries(nested)) {
      if (key !== 'guidance_params' && value !== null && typeof value === 'object') return false;
    }
  } else if (d.status !== undefined || d.status_code !== undefined || d.message !== undefined) return false;
  if (
    d.success !== false ||
    d.dispatch !== false ||
    d.outcome_certainty !== 'not_executed' ||
    (d.error_code !== 'billing_debt' && d.error_code !== 'insufficient_credits') ||
    typeof d.execution_id !== 'string' ||
    !d.execution_id.trim()
  )
    return false;
  if (d.reason_code !== undefined && typeof d.reason_code !== 'string') return false;
  if (
    d.reason_code !== undefined &&
    !(d.error_code === 'billing_debt'
      ? ['billing_debt', 'legacy_billing_debt', 'billing_account_unavailable'].includes(d.reason_code as string)
      : d.reason_code === 'insufficient_credits')
  )
    return false;
  if (d.result !== undefined) {
    if (!d.result || typeof d.result !== 'object' || Array.isArray(d.result)) return false;
    const result = d.result as Record<string, unknown>;
    if (
      Object.keys(result).some((key) => key !== 'data') ||
      !result.data ||
      typeof result.data !== 'object' ||
      Array.isArray(result.data) ||
      Object.keys(result.data).length !== 0
    )
      return false;
  }
  return true;
}
