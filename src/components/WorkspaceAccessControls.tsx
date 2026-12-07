import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  ClipboardEdit,
  Eye,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users
} from 'lucide-react';
import {
  fetchOrganizationMembersForOwner,
  fetchWorkspaceChangeRequestsForCaller,
  fetchWorkspaceMemberships,
  inviteWorkspaceMemberByEmail,
  isValidUuid,
  submitWorkspaceChangeRequest,
  supabase,
  SUPABASE_EMAIL_REGEX,
  switchActiveWorkspace,
  verifyActiveSupabaseSessionUser,
  verifySupabaseAccessFromServer,
  type ChangeRequestAction,
  type InvitableWorkspaceRole,
  type OrganizationMembershipItem,
  type WorkspaceChangeRequest
} from '../lib/supabaseClient';
import { mapSupabaseUser } from '../services/propertyApi';
import type { UserSession } from '../types/propertyReceipt';
import { isStrictSuperAdminSession } from '../utils/privileges';

interface WorkspaceAccessControlsProps {
  user: UserSession;
  onSessionVerified: (nextUser: UserSession) => void;
  onClearStaleWorkspace: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const INVITABLE_ROLE_OPTIONS: { value: InvitableWorkspaceRole; label: string }[] = [
  { value: 'manager', label: 'manager (Workspace Manager)' },
  { value: 'contributor', label: 'contributor (Entry & Dispatch)' },
  { value: 'viewer', label: 'viewer (Read-Only)' }
];

const CHANGE_REQUEST_TABLE_OPTIONS: { value: string; label: string }[] = [
  { value: 'transactions', label: 'Expense / Purchase / Transaction' },
  { value: 'rental_receipts', label: 'Rental Receipt' },
  { value: 'rental_properties', label: 'Property Unit' },
  { value: 'rental_contracts', label: 'Lease Contract' },
  { value: 'stock_items', label: 'Inventory / Stock Item' },
  { value: 'vehicles', label: 'Fleet Vehicle / Fuel / Maint.' },
  { value: 'accounts', label: 'Payment Account' }
];

export const WorkspaceAccessControls: React.FC<WorkspaceAccessControlsProps> = ({
  user,
  onSessionVerified,
  onClearStaleWorkspace,
  onNotify
}) => {
  const isSupabaseSession = user.authProvider === 'supabase' && !user.isDemo;
  const isPlatformAdmin =
    isStrictSuperAdminSession(user) ||
    (isSupabaseSession ? user.platformRole === 'app_admin' : Boolean(user.isAppAdmin));
  const hasVerifiedMembership = Boolean(
    user.hasWorkspaceMembership &&
      user.organizationId &&
      user.workspaceRole &&
      (!isSupabaseSession || isValidUuid(user.organizationId))
  );
  const isVerifiedOwner = Boolean(isSupabaseSession && hasVerifiedMembership && user.workspaceRole === 'owner');
  const isVerifiedViewer = Boolean(isSupabaseSession && hasVerifiedMembership && user.workspaceRole === 'viewer');

  const [memberships, setMemberships] = useState<OrganizationMembershipItem[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>(user.organizationId || '');
  const [loadingMemberships, setLoadingMemberships] = useState(false);
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  const [orgMembers, setOrgMembers] = useState<OrganizationMembershipItem[]>([]);
  const [loadingOrgMembers, setLoadingOrgMembers] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<InvitableWorkspaceRole>('viewer');
  const [inviting, setInviting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);

  // Viewer Change Request Proposal state (submit-only with status = 'pending'; zero approval/admin controls)
  const [proposalAction, setProposalAction] = useState<ChangeRequestAction>('create');
  const [proposalTable, setProposalTable] = useState<string>('transactions');
  const [proposalTargetId, setProposalTargetId] = useState('');
  const [proposalAmount, setProposalAmount] = useState('');
  const [proposalReason, setProposalReason] = useState('');
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [changeRequests, setChangeRequests] = useState<WorkspaceChangeRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [proposalNotice, setProposalNotice] = useState<string | null>(null);

  useEffect(() => {
    setSelectedOrgId(user.organizationId || '');
  }, [user.organizationId]);

  const refreshVerifiedAccess = useCallback(async () => {
    if (!isSupabaseSession) return;
    setLoadingMemberships(true);
    setAccessError(null);
    try {
      const sbUser = await verifyActiveSupabaseSessionUser(user.id);
      const { data: sessionRes } = await supabase.auth.getSession();
      const accessToken = sessionRes?.session?.access_token;

      const [list, verified] = await Promise.all([
        fetchWorkspaceMemberships(sbUser.id),
        verifySupabaseAccessFromServer(sbUser)
      ]);
      setMemberships(list);

      let nextUser: UserSession = mapSupabaseUser(sbUser, verified);
      if (accessToken) {
        try {
          const meRes = await fetch('/api/auth/me', {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`
            }
          });
          const meJson = await meRes.json().catch(() => null);
          if (
            meRes.ok &&
            meJson?.ok &&
            meJson?.user &&
            meJson.user.id === sbUser.id &&
            meJson.user.organizationId === verified.organizationId &&
            meJson.user.workspaceRole === verified.workspaceRole
          ) {
            nextUser = meJson.user;
          }
        } catch {
          // Verified RPC state already computed
        }
      }

      setSelectedOrgId(nextUser.organizationId || '');
      onSessionVerified(nextUser);
    } catch (err: any) {
      const msg = err?.message || 'Unable to verify organization memberships.';
      setMemberships([]);
      setOrgMembers([]);
      setSelectedOrgId('');
      setAccessError(msg);
      onClearStaleWorkspace();
    } finally {
      setLoadingMemberships(false);
    }
  }, [isSupabaseSession, onClearStaleWorkspace, onSessionVerified, user.id]);

  const loadOwnerMembers = useCallback(async () => {
    if (!isVerifiedOwner || !user.organizationId || !isValidUuid(user.organizationId)) {
      setOrgMembers([]);
      return;
    }
    setLoadingOrgMembers(true);
    try {
      await verifyActiveSupabaseSessionUser(user.id);
      const rows = await fetchOrganizationMembersForOwner(user.organizationId);
      setOrgMembers(rows);
    } catch (err: any) {
      setOrgMembers([]);
      onNotify('error', err?.message || 'Unable to load workspace member roster.');
    } finally {
      setLoadingOrgMembers(false);
    }
  }, [isVerifiedOwner, onNotify, user.id, user.organizationId]);

  const loadViewerChangeRequests = useCallback(async () => {
    if (!isVerifiedViewer || !user.organizationId || !isValidUuid(user.organizationId)) {
      setChangeRequests([]);
      return;
    }
    setLoadingRequests(true);
    try {
      const rows = await fetchWorkspaceChangeRequestsForCaller(user.id, user.organizationId);
      setChangeRequests(rows);
    } catch (err: any) {
      setProposalNotice(err?.message || 'Unable to load submitted change requests.');
    } finally {
      setLoadingRequests(false);
    }
  }, [isVerifiedViewer, user.id, user.organizationId]);

  useEffect(() => {
    if (isSupabaseSession) {
      refreshVerifiedAccess();
    }
  }, [isSupabaseSession, refreshVerifiedAccess]);

  useEffect(() => {
    if (isVerifiedOwner && user.organizationId) {
      loadOwnerMembers();
    } else {
      setOrgMembers([]);
    }
  }, [isVerifiedOwner, loadOwnerMembers, user.organizationId]);

  useEffect(() => {
    if (isVerifiedViewer && user.organizationId) {
      loadViewerChangeRequests();
    } else {
      setChangeRequests([]);
    }
  }, [isVerifiedViewer, loadViewerChangeRequests, user.organizationId]);

  const handleSwitchWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseSession) return;
    const targetOrg = selectedOrgId.trim();
    if (!targetOrg || !isValidUuid(targetOrg)) {
      setAccessError('Select a valid verified workspace UUID before switching.');
      return;
    }

    const candidate = memberships.find(m => m.organization_id === targetOrg);
    if (!candidate || !candidate.role) {
      setAccessError('Switch blocked: no valid organization_members membership exists for this workspace.');
      return;
    }

    setSwitchingWorkspace(true);
    setAccessError(null);
    try {
      const sbUser = await verifyActiveSupabaseSessionUser(user.id);
      const verified = await switchActiveWorkspace(sbUser.id, targetOrg);
      const { data: sessionRes } = await supabase.auth.getSession();
      const accessToken = sessionRes?.session?.access_token;

      let nextUser: UserSession = mapSupabaseUser(sbUser, verified);
      if (accessToken) {
        try {
          const meRes = await fetch('/api/auth/me', {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`
            }
          });
          const meJson = await meRes.json().catch(() => null);
          if (meRes.status === 401 || meRes.status === 403) {
            throw new Error(meJson?.error || 'Backend /api/auth/me rejected workspace verification.');
          }
          if (
            meRes.ok &&
            meJson?.ok &&
            meJson?.user &&
            meJson.user.id === sbUser.id &&
            meJson.user.organizationId === targetOrg &&
            meJson.user.workspaceRole === verified.workspaceRole
          ) {
            nextUser = meJson.user;
          }
        } catch (meErr: any) {
          if (meErr?.message?.includes('rejected')) throw meErr;
        }
      }

      if (!nextUser.hasWorkspaceMembership || nextUser.organizationId !== targetOrg || !nextUser.workspaceRole) {
        throw new Error('Workspace switch failed membership verification.');
      }

      setMemberships(verified.memberships);
      onSessionVerified(nextUser);
      onNotify('success', `Active workspace switched (${nextUser.workspaceName || targetOrg}).`);
    } catch (err: any) {
      // Fail closed: re-check active profile and clear stale workspace display on error
      try {
        const { data: latestProfile, error: latestErr } = await supabase
          .from('profiles')
          .select('organization_id')
          .eq('id', user.id)
          .maybeSingle();
        if (latestErr || !latestProfile || latestProfile.organization_id !== user.organizationId) {
          onClearStaleWorkspace();
        }
      } catch {
        onClearStaleWorkspace();
      }
      setSelectedOrgId('');
      setOrgMembers([]);
      onClearStaleWorkspace();
      onSessionVerified({
        ...user,
        organizationId: null,
        workspaceName: null,
        workspaceRole: null,
        hasWorkspaceMembership: false,
        isPrimary: false,
        vaultId: undefined
      });
      const msg = err?.message || 'Workspace switch blocked: membership verification failed.';
      setAccessError(msg);
      onNotify('error', msg);
    } finally {
      setSwitchingWorkspace(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isVerifiedOwner || !user.organizationId || !isValidUuid(user.organizationId)) {
      onNotify('error', 'Only a verified workspace owner can invite members.');
      return;
    }
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!SUPABASE_EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 254) {
      const msg = 'Enter a valid email address (maximum 254 characters).';
      setInviteNotice(msg);
      setAccessError(msg);
      return;
    }

    setInviting(true);
    setAccessError(null);
    setInviteNotice(null);
    try {
      await verifyActiveSupabaseSessionUser(user.id);
      const res = await inviteWorkspaceMemberByEmail(
        user.id,
        user.organizationId,
        cleanEmail,
        inviteRole
      );
      setOrgMembers(res.members);
      setInviteEmail('');
      setInviteNotice(res.notice);
      onNotify('success', res.notice);
    } catch (err: any) {
      const msg = err?.message || 'Unable to invite workspace member.';
      setInviteNotice(msg);
      setAccessError(msg);
      onNotify('error', msg);
    } finally {
      setInviting(false);
    }
  };

  const handleSubmitChangeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isVerifiedViewer || !user.organizationId || !isValidUuid(user.organizationId)) {
      onNotify('error', 'Verified viewer workspace membership is required to submit change requests.');
      return;
    }
    const cleanReason = proposalReason.trim();
    if (!cleanReason) {
      setProposalNotice('Enter a short description of what you are requesting.');
      return;
    }

    setSubmittingProposal(true);
    setProposalNotice(null);
    try {
      const parsedAmount = proposalAmount.trim() ? Number(proposalAmount) : undefined;
      const created = await submitWorkspaceChangeRequest(user.id, {
        organizationId: user.organizationId,
        action: proposalAction,
        targetTable: proposalTable,
        targetId: proposalTargetId.trim() || null,
        reason: cleanReason,
        payload: {
          ...(parsedAmount !== undefined && Number.isFinite(parsedAmount) ? { amount: parsedAmount } : {}),
          ...(proposalTargetId.trim() ? { target_reference: proposalTargetId.trim() } : {})
        }
      });
      setChangeRequests(prev => [created, ...prev]);
      setProposalReason('');
      setProposalTargetId('');
      setProposalAmount('');
      const msg = 'Change request submitted (status: pending) for Owner/Manager review.';
      setProposalNotice(msg);
      onNotify('success', msg);
    } catch (err: any) {
      const msg = err?.message || 'Unable to submit change request.';
      setProposalNotice(msg);
      onNotify('error', msg);
    } finally {
      setSubmittingProposal(false);
    }
  };

  if (!isSupabaseSession) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-xs space-y-2">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Workspace Switching &amp; Member Governance
        </h3>
        <p className="text-slate-500 dark:text-slate-400">
          Multi-workspace switching and database-verified member invitations require an authenticated Supabase session.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Platform vs Workspace Authority Separation Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Workspace Membership &amp; Authority Status</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Platform administration (<span className="font-mono">is_super_admin()</span> /{' '}
              <span className="font-mono">is_app_admin()</span>) is strictly separated from organization workspace membership (<span className="font-mono">organization_members</span>).
            </p>
          </div>
          <button
            type="button"
            onClick={refreshVerifiedAccess}
            disabled={loadingMemberships}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMemberships ? 'animate-spin' : ''}`} />
            <span>Re-verify Access</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Platform Authority (RPC Verified)</p>
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>
                {user.platformRole === 'super_admin'
                  ? 'Super Admin'
                  : user.platformRole === 'app_admin'
                    ? 'App Admin'
                    : 'Standard Platform Account'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isPlatformAdmin
                ? 'Platform governance enabled via verified RPCs. Does not grant workspace Owner/Manager data access.'
                : 'No platform-wide admin role.'}
            </p>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              Active Workspace Authority (organization_members)
            </p>
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
              {hasVerifiedMembership ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {user.workspaceName || user.organizationId} &bull; {user.workspaceRole}
                  </span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  <span>No Verified Workspace Membership</span>
                </>
              )}
            </div>
            <p className="text-[11px] font-mono text-slate-500 truncate">
              {hasVerifiedMembership ? `Org ID: ${user.organizationId}` : 'No organization_members row for active profile workspace'}
            </p>
          </div>
        </div>

        {!hasVerifiedMembership && (
          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <div className="space-y-1">
              <p className="font-bold">Cloud Sync Blocked (Local Saved)</p>
              <p>
                {isPlatformAdmin
                  ? 'Platform authority is active without an organization_members membership row. You do not have workspace Owner/Manager access; any local pending edits stay preserved safely on this device.'
                  : 'You do not have an active verified organization_members membership. Cloud sync is blocked fail-closed and local edits remain preserved.'}
              </p>
            </div>
          </div>
        )}

        {accessError && (
          <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs font-medium text-red-700 dark:text-red-300">
            {accessError}
          </div>
        )}
      </div>

      {/* Workspace Switcher */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Switch Active Workspace</span>
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switches only to organizations where your account holds a verified <span className="font-mono">organization_members</span> row.
          </p>
        </div>

        {memberships.length === 0 ? (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-xs text-slate-500">
            No <span className="font-mono">organization_members</span> memberships found for your user ID.
          </div>
        ) : (
          <form onSubmit={handleSwitchWorkspace} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end text-xs min-w-0">
            <div className="flex-1 min-w-0">
              <label htmlFor="workspace-switch-select" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Verified Workspaces ({memberships.length})
              </label>
              <select
                id="workspace-switch-select"
                value={selectedOrgId}
                onChange={e => setSelectedOrgId(e.target.value)}
                disabled={switchingWorkspace || loadingMemberships}
                className="w-full min-w-0 truncate px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white"
              >
                <option value="">-- Select Verified Workspace --</option>
                {memberships.map(m => (
                  <option key={m.organization_id} value={m.organization_id}>
                    {m.organization_name || m.organization_id} ({m.role})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={switchingWorkspace || loadingMemberships || !selectedOrgId}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {switchingWorkspace ? 'Verifying & Switching...' : 'Switch Workspace'}
            </button>
          </form>
        )}
      </div>

      {/* Viewer Read-Only Guard & Change Request Proposal Submission */}
      {isVerifiedViewer && user.organizationId && (
        <div className="bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-900/70 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Eye className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                <span>Read-Only Viewer Access &amp; Change Request Proposals</span>
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your <span className="font-mono font-semibold">viewer</span> role cannot modify workspace records directly or access approval/admin controls. Submit a pending proposal below for an Owner or Manager to review.
              </p>
            </div>
            <button
              type="button"
              onClick={loadViewerChangeRequests}
              disabled={loadingRequests}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
              <span>My Proposals ({changeRequests.length})</span>
            </button>
          </div>

          <form onSubmit={handleSubmitChangeRequest} className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
            <div className="sm:col-span-3">
              <label htmlFor="viewer-proposal-action" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Proposal Type
              </label>
              <select
                id="viewer-proposal-action"
                value={proposalAction}
                onChange={e => setProposalAction(e.target.value as ChangeRequestAction)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white"
              >
                <option value="create">create (New Request)</option>
                <option value="update">update (Suggest Edit)</option>
                <option value="delete">delete (Request Removal)</option>
              </select>
            </div>

            <div className="sm:col-span-5">
              <label htmlFor="viewer-proposal-table" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Workspace Record Area
              </label>
              <select
                id="viewer-proposal-table"
                value={proposalTable}
                onChange={e => setProposalTable(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white"
              >
                {CHANGE_REQUEST_TABLE_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="viewer-proposal-amount" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Amount (Optional)
              </label>
              <input
                id="viewer-proposal-amount"
                type="number"
                step="0.01"
                value={proposalAmount}
                onChange={e => setProposalAmount(e.target.value)}
                placeholder="e.g. 1500.00"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
              />
            </div>

            {proposalAction !== 'create' && (
              <div className="sm:col-span-12">
                <label htmlFor="viewer-proposal-target-id" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Target Record Reference / ID (Optional)
                </label>
                <input
                  id="viewer-proposal-target-id"
                  type="text"
                  maxLength={120}
                  value={proposalTargetId}
                  onChange={e => setProposalTargetId(e.target.value)}
                  placeholder="Receipt #, Unit code, or record ID"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                />
              </div>
            )}

            <div className="sm:col-span-9">
              <label htmlFor="viewer-proposal-reason" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Proposal Details / Reason
              </label>
              <input
                id="viewer-proposal-reason"
                type="text"
                required
                maxLength={1000}
                value={proposalReason}
                onChange={e => setProposalReason(e.target.value)}
                placeholder="Describe the requested expense, purchase, or record update..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-3 flex items-end">
              <button
                type="submit"
                disabled={submittingProposal}
                className="w-full px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>{submittingProposal ? 'Submitting...' : 'Submit Proposal'}</span>
              </button>
            </div>
          </form>

          {proposalNotice && (
            <p role="status" className="text-xs font-medium text-purple-700 dark:text-purple-300">
              {proposalNotice}
            </p>
          )}

          {changeRequests.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {changeRequests.map((req, idx) => (
                <div key={req.id || `cr-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ClipboardEdit className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                      <span className="font-mono font-bold uppercase text-[11px] text-slate-900 dark:text-white">
                        {req.action}
                      </span>
                      <span className="text-slate-400">&bull;</span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {req.target_table}
                      </span>
                    </div>
                    {req.reason && (
                      <p className="text-slate-600 dark:text-slate-400 truncate">{req.reason}</p>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md border font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                      req.status === 'approved'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : req.status === 'rejected'
                          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {req.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Member Invitation (Verified Workspace Owner ONLY) */}
      {isVerifiedOwner && user.organizationId && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Invite Workspace Member (Verified Owner Only)</span>
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Adds existing users directly to <span className="font-mono">organization_members</span> via <span className="font-mono">add_member_by_email</span> with pre/post verification.
              </p>
            </div>
            <button
              type="button"
              onClick={loadOwnerMembers}
              disabled={loadingOrgMembers}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">{loadingOrgMembers ? 'Loading...' : `Members (${orgMembers.length})`}</span>
            </button>
          </div>

          <form onSubmit={handleInviteMember} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
            <div className="sm:col-span-6">
              <label htmlFor="invite-member-email" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Member Email
              </label>
              <input
                id="invite-member-email"
                type="email"
                required
                maxLength={254}
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                placeholder="colleague@company.com"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <div className="sm:col-span-4">
              <label htmlFor="invite-member-role" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Workspace Role
              </label>
              <select
                id="invite-member-role"
                value={inviteRole}
                onChange={e => setInviteRole(e.target.value as InvitableWorkspaceRole)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white"
              >
                {INVITABLE_ROLE_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={inviting || loadingMemberships}
                className="w-full px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {inviting ? 'Inviting...' : 'Invite'}
              </button>
            </div>
          </form>

          {inviteNotice && (
            <p role="status" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {inviteNotice}
            </p>
          )}

          {orgMembers.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {orgMembers.map((m, idx) => (
                <div key={`${m.user_id || m.email || idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                      {m.full_name || m.email || m.user_id}
                    </p>
                    {m.email && <p className="text-[11px] font-mono text-slate-500 truncate">{m.email}</p>}
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] font-semibold">
                    {m.role}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
