import { supabase } from './supabase';

// Starts the approval chain for a freshly saved form submission.
//
// It asks the database (start_approval_chain) to copy the chain into
// form_approvals. That works no matter WHO is submitting: the employee, or an
// admin / HR filling the form in on someone else's behalf (the old direct insert
// was blocked by RLS for anyone but the approver / HR / superuser).
//
// Which chain is used:
//   1. the employee's chain for THIS form, if HR set one up
//   2. otherwise the employee's default chain (HR > Approval Chains page)
//
// If supabase/overtime_form.sql has not been run yet the function does not exist,
// so we fall back to doing the same thing from the app.

export type ChainResult = { steps: number; error?: string };

export async function startApprovalChain(
  submissionId: string,
  employeeId: string,
  templateId: string,
): Promise<ChainResult> {
  const { data, error } = await supabase.rpc('start_approval_chain', { p_submission_id: submissionId });
  if (!error) return { steps: Number(data ?? 0) };

  const missing =
    error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message);
  if (!missing) return { steps: 0, error: error.message };

  // ---- fallback (function not installed yet) ----
  let { data: chain } = await supabase
    .from('approval_chains').select('approver_id, approval_order')
    .eq('employee_id', employeeId).eq('template_id', templateId).order('approval_order');
  if (!chain || chain.length === 0) {
    const res = await supabase
      .from('approval_chains').select('approver_id, approval_order')
      .eq('employee_id', employeeId).is('template_id', null).order('approval_order');
    chain = res.data;
  }
  if (!chain || chain.length === 0) return { steps: 0 };

  const { error: insErr } = await supabase.from('form_approvals').insert(
    chain.map((c: any) => ({
      submission_id: submissionId, approver_id: c.approver_id, approval_order: c.approval_order, status: 'pending',
    })),
  );
  if (insErr) return { steps: 0, error: insErr.message };
  return { steps: chain.length };
}
