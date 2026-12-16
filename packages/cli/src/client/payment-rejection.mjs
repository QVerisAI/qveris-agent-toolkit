/** Accept only the documented pre-dispatch Execute rejection shape. */
export function isPreDispatchPaymentRejection(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const allowed = new Set([
    "execution_id",
    "result",
    "success",
    "error_code",
    "reason_code",
    "error_message",
    "dispatch",
    "outcome_certainty",
    "execution_time",
    "remaining_credits",
  ]);
  if (!Object.keys(d).every((key) => allowed.has(key))) return false;
  if (
    d.success !== false ||
    d.dispatch !== false ||
    d.outcome_certainty !== "not_executed" ||
    !["billing_debt", "insufficient_credits"].includes(d.error_code) ||
    typeof d.execution_id !== "string" ||
    !d.execution_id.trim()
  )
    return false;
  if (d.reason_code !== undefined && typeof d.reason_code !== "string") return false;
  if (
    d.reason_code !== undefined &&
    !(d.error_code === "billing_debt"
      ? ["billing_debt", "legacy_billing_debt", "billing_account_unavailable"].includes(d.reason_code)
      : d.reason_code === "insufficient_credits")
  )
    return false;
  if (d.result !== undefined) {
    if (
      !d.result ||
      typeof d.result !== "object" ||
      Array.isArray(d.result) ||
      Object.keys(d.result).some((key) => key !== "data") ||
      !d.result.data ||
      typeof d.result.data !== "object" ||
      Array.isArray(d.result.data) ||
      Object.keys(d.result.data).length
    )
      return false;
  }
  return true;
}
