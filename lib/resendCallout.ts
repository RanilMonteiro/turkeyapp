import { supabase } from './supabase';

export type ResendResult =
  | { ok: true; technicians: number; notified: number; noPushToken: number }
  | { ok: false; error: string };

/**
 * Re-send a pending callout to technicians (push notification again).
 * Pass branchIds to widen/narrow who receives it; omit to keep its branches.
 * Runs the "resend-callout" edge function (supabase/functions/resend-callout).
 */
export async function resendCallout(calloutId: string, branchIds?: string[]): Promise<ResendResult> {
  const { data, error } = await supabase.functions.invoke('resend-callout', {
    body: { callout_id: calloutId, ...(branchIds ? { branch_ids: branchIds } : {}) },
  });

  if (error) {
    // Errors from our function come back as a Response with { error: '...' }
    let message = error.message;
    const ctx: any = (error as any).context;
    if (ctx && typeof ctx.json === 'function') {
      try { message = (await ctx.json())?.error ?? message; } catch {}
    }
    if (/not found|404|Failed to send a request/i.test(message)) {
      message = 'The resend function is not deployed yet. Deploy supabase/functions/resend-callout first.';
    }
    return { ok: false, error: message };
  }
  if (data?.error) return { ok: false, error: data.error };
  return { ok: true, technicians: data?.technicians ?? 0, notified: data?.notified ?? 0, noPushToken: data?.no_push_token ?? 0 };
}

/** "3 times · last 27 Nov, 14:32" */
export function sentSummary(count?: number | null, last?: string | null): string {
  const n = count ?? 0;
  if (!n) return 'Not resent yet';
  const when = last
    ? new Date(last).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '';
  return `Resent ${n} time${n === 1 ? '' : 's'}${when ? ` · last ${when}` : ''}`;
}
