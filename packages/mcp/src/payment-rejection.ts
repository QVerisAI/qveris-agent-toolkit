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
  ]);
  if (!Object.keys(d).every((key) => allowed.has(key))) return false;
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
