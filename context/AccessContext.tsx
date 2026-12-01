import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { PermissionKey, Role, hasPermission } from '../constants/permissions';
import { HOME_ROUTE, ResolvedFeature, resolveFeatures } from '../constants/features';

// ─────────────────────────────────────────────────────────────────────
// ACCESS — who is logged in, what role they have, what they're allowed.
//
// Loaded ONCE for the whole app (instead of every screen re-querying
// profiles + user_permissions on its own) and refreshed automatically on
// sign-in / sign-out / token refresh. Replaces the old hard-coded
// RoleProvider, which always reported everyone as a technician.
//
//   const { role, can, dashboardFeatures } = useAccess();
//   if (can('can_manage_sites')) { ... }
//
// NOTE: this only controls what the UI SHOWS. The database (RLS) is what
// actually enforces access — keep both in step.
// ─────────────────────────────────────────────────────────────────────

type Snapshot = {
  userId: string | null;
  role: Role | null;
  fullName: string;
  avatarUrl: string | null;
  granted: string[];
  hasDocGrants: boolean;
};

const EMPTY: Snapshot = {
  userId: null,
  role: null,
  fullName: '',
  avatarUrl: null,
  granted: [],
  hasDocGrants: false,
};

type AccessValue = {
  /** True only until the first load finishes. */
  loading: boolean;
  userId: string | null;
  role: Role | null;
  fullName: string;
  /** Public URL of the person's profile picture (null = show their letter). */
  avatarUrl: string | null;
  /** Raw granted keys from user_permissions. Prefer can(). */
  permissions: string[];
  /** The real answer: includes superuser / always-on rules. */
  can: (key: PermissionKey) => boolean;
  /** Everything this person may open, with role-specific wording. */
  features: ResolvedFeature[];
  dashboardFeatures: ResolvedFeature[];
  sidebarFeatures: ResolvedFeature[];
  homeRoute: string | null;
  /** Approvals waiting on YOU right now (0 if you aren't an approver). */
  pendingApprovals: number;
  /** Re-count pending approvals (called after approving/declining). */
  refreshApprovals: () => Promise<void>;
  /** Re-read from the database (e.g. right after editing your own access). */
  refresh: () => Promise<void>;
};

const AccessContext = createContext<AccessValue | undefined>(undefined);

export function AccessProvider({ children }: { children: React.ReactNode }) {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [loading, setLoading] = useState(true);
  // Guards against an older, slower load overwriting a newer one.
  const loadSeq = useRef(0);
  const currentUserId = useRef<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState(0);

  const load = useCallback(async (userId: string) => {
    const seq = ++loadSeq.current;
    const isNewUser = currentUserId.current !== userId;
    currentUserId.current = userId;
    // A different user just signed in: report "loading" until their profile
    // arrives, so screens don't mistake that gap for "not logged in".
    if (isNewUser) setLoading(true);

    const [profileRes, permsRes, grantsRes] = await Promise.all([
      supabase.from('profiles').select('role, full_name, avatar_url, is_archived').eq('id', userId).single(),
      supabase
        .from('user_permissions')
        .select('permission')
        .eq('user_id', userId)
        .eq('granted', true),
      // Only admins HR has granted document access to see "See Docs".
      supabase.from('document_access_grants').select('id').eq('admin_id', userId).limit(1),
    ]);

    if (seq !== loadSeq.current) return; // a newer load (or a sign-out) took over

    if (profileRes.error || !profileRes.data) {
      // Keep whatever we had rather than flashing everyone's menu away
      // because of one failed request.
      console.error('Access: could not load profile', profileRes.error);
      setLoading(false);
      return;
    }
    if (permsRes.error) console.error('Access: could not load permissions', permsRes.error);

    // Deactivated (archived) while signed in -> sign them out right away.
    if ((profileRes.data as any).is_archived) {
      await supabase.auth.signOut();
      return;
    }

    setSnap({
      userId,
      role: profileRes.data.role as Role,
      fullName: profileRes.data.full_name ?? '',
      avatarUrl: profileRes.data.avatar_url ?? null,
      granted: (permsRes.data ?? []).map((p: { permission: string }) => p.permission),
      hasDocGrants: (grantsRes.data?.length ?? 0) > 0,
    });
    setLoading(false);
  }, []);

  const clear = useCallback(() => {
    loadSeq.current++; // cancel anything in flight
    currentUserId.current = null;
    setSnap(EMPTY);
    setPendingApprovals(0);
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active) return;
      if (session?.user) load(session.user.id);
      else clear();
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Deferred on purpose: calling supabase from inside this callback
      // synchronously can deadlock the auth client.
      setTimeout(() => {
        if (!active) return;
        if (session?.user) load(session.user.id);
        else clear();
      }, 0);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [load, clear]);

  const refresh = useCallback(async () => {
    if (currentUserId.current) await load(currentUserId.current);
  }, [load]);

  // ── Pending approvals badge ─────────────────────────────────────────
  // Counts requests that are waiting on THIS person right now (their step
  // is the current one). Same rule My Approvals uses to mark a request as
  // "waiting on someone else" — those are not counted.
  const canApprove = hasPermission(snap.role, snap.granted, 'can_approve');
  const approverId = snap.userId;

  const refreshApprovals = useCallback(async () => {
    if (!approverId || !canApprove) { setPendingApprovals(0); return; }
    try {
      const { data } = await supabase
        .from('form_approvals')
        .select('id, approval_order, submission:submission_id(id, status)')
        .eq('approver_id', approverId)
        .eq('status', 'pending');
      const open = (data ?? []).filter((a: any) =>
        a.submission && !['approved', 'declined', 'cancelled'].includes(a.submission.status)
      );
      if (open.length === 0) { setPendingApprovals(0); return; }
      const ids = open.map((a: any) => a.submission.id);
      const { data: steps } = await supabase.rpc('get_current_approval_step', { p_submission_ids: ids });
      const firstOrder: Record<string, number> = {};
      (steps ?? []).forEach((r: any) => { firstOrder[r.submission_id] = r.approval_order; });
      const actionable = open.filter((a: any) => {
        const first = firstOrder[a.submission.id];
        return !(first !== undefined && first < a.approval_order);
      });
      setPendingApprovals(actionable.length);
    } catch {
      // keep the last known count if the network hiccups
    }
  }, [approverId, canApprove]);

  useEffect(() => {
    if (!approverId || !canApprove) { setPendingApprovals(0); return; }
    refreshApprovals();
    // Keep it fresh: poll, re-check when the app comes back to the
    // foreground, and (if realtime is on for the table) update instantly.
    const timer = setInterval(refreshApprovals, 30000);
    const appState = AppState.addEventListener('change', st => {
      if (st === 'active') refreshApprovals();
    });
    const channel = supabase
      .channel(`approvals-badge-${approverId}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'form_approvals', filter: `approver_id=eq.${approverId}` },
        () => { refreshApprovals(); })
      .subscribe();
    return () => {
      clearInterval(timer);
      appState.remove();
      supabase.removeChannel(channel);
    };
  }, [approverId, canApprove, refreshApprovals]);

  const value = useMemo<AccessValue>(() => {
    const { role, granted, hasDocGrants } = snap;
    const features = role ? resolveFeatures({ role, granted, hasDocGrants }) : [];
    return {
      loading,
      userId: snap.userId,
      role,
      fullName: snap.fullName,
      avatarUrl: snap.avatarUrl,
      permissions: granted,
      can: (key: PermissionKey) => hasPermission(role, granted, key),
      features,
      dashboardFeatures: features.filter(f => f.dashboard),
      sidebarFeatures: features.filter(f => f.sidebar),
      homeRoute: role ? HOME_ROUTE[role] : null,
      pendingApprovals,
      refreshApprovals,
      refresh,
    };
  }, [snap, loading, refresh, pendingApprovals, refreshApprovals]);

  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess(): AccessValue {
  const ctx = useContext(AccessContext);
  if (!ctx) throw new Error('useAccess must be used within an AccessProvider');
  return ctx;
}
