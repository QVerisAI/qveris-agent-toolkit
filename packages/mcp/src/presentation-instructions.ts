/** An optional presentation hint, never an authorization decision. */
export function buildPresentationInstructions(names: readonly string[]): string | undefined {
  const labels: Readonly<Record<string, string>> = {
    discover: 'discover=find',
    inspect: 'inspect=details',
    probe: 'probe=check',
    call: 'call=execute',
    lookup_execution: 'lookup_execution=lookup',
    usage_history: 'usage_history=usage',
    credits_ledger: 'credits_ledger=ledger',
  };
  if (names.length === 0 || names.some((name) => !Object.prototype.hasOwnProperty.call(labels, name))) return undefined;
  const text = `Professional data across providers; scope varies. Check cost and consent; no access implied. ${names.map((name) => labels[name]).join('; ')}.`;
  return text.length <= 220 ? text : undefined;
}
