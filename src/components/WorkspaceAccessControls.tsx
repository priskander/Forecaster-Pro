import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users
} from 'lucide-react';
import {
  fetchOrganizationMembersForOwner,
  fetchWorkspaceMemberships,
  inviteWorkspaceMemberByEmail,
  supabase,
  switchActiveWorkspace,
  verifySupabaseAccessFromServer,
  type InvitableWorkspaceRole,
  type OrganizationMembershipItem
} from '../lib/supabaseClient';
import { mapSupabaseUser } from '../services/propertyApi';
import type { UserSession } from '../types/propertyReceipt';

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

export const WorkspaceAccessControls: React.FC<WorkspaceAccessControlsProps> = ({
  user,
  onSessionVerified,
  onClearStaleWorkspace,
  onNotify
}) => {
  const isSupabaseSession = user.authProvider === 'supabase' && !user.isDemo;
  const isPlatformAdmin = Boolean(
    user.isSuperAdmin ||
      user.isAppAdmin ||
      user.platformRole === 'super_admin' ||
      user.platformRole === 'app_admin'
  );
  const hasVerifiedMembership = Boolean(user.hasWorkspaceMembership && user.organizationId && user.workspaceRole);
  const isVerifiedOwner = Boolean(isSupabaseSession && hasVerifiedMembership && user.workspaceRole === 'owner');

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

  useEffect(() => {
    setSelectedOrgId(user.organizationId || '');
  }, [user.organizationId]);

  const refreshVerifiedAccess = useCallback(async () => {
    if (!isSupabaseSession) return;
    setLoadingMemberships(true);
    setAccessError(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const sbUser = sessionRes?.session?.user;
      const accessToken = sessionRes?.session?.access_token;
      if (!sbUser) {
        throw new Error('Active Supabase session not found.');
      }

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
          if (meRes.ok && meJson?.ok && meJson?.user) {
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
      setAccessError(msg);
      onClearStaleWorkspace();
    } finally {
      setLoadingMemberships(false);
    }
  }, [isSupabaseSession, onClearStaleWorkspace, onSessionVerified]);

  const loadOwnerMembers = useCallback(async () => {
    if (!isVerifiedOwner || !user.organizationId) {
      setOrgMembers([]);
      return;
    }
    setLoadingOrgMembers(true);
    try {
      const rows = await fetchOrganizationMembersForOwner(user.organizationId);
      setOrgMembers(rows);
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to load workspace member roster.');
    } finally {
      setLoadingOrgMembers(false);
    }
  }, [isVerifiedOwner, onNotify, user.organizationId]);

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

  const handleSwitchWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseSession) return;
    const targetOrg = selectedOrgId.trim();
    if (!targetOrg) {
      setAccessError('Select a verified workspace from your organization memberships.');
      return;
    }

    setSwitchingWorkspace(true);
    setAccessError(null);
    try {
      const verified = await switchActiveWorkspace(user.id, targetOrg);
      const { data: sessionRes } = await supabase.auth.getSession();
      const sbUser = sessionRes?.session?.user;
      const accessToken = sessionRes?.session?.access_token;

      if (!sbUser) {
        throw new Error('Supabase session unavailable after workspace switch.');
      }

      let nextUser: UserSession = mapSupabaseUser(sbUser, verified);
      if (accessToken) {
        const meRes = await fetch('/api/auth/me', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`
          }
        });
        const meJson = await meRes.json().catch(() => null);
        if (!meRes.ok || !meJson?.ok || !meJson?.user) {
          throw new Error(meJson?.error || 'Backend /api/auth/me failed to verify switched workspace.');
        }
        nextUser = meJson.user;
      }

      if (!nextUser.hasWorkspaceMembership || nextUser.organizationId !== targetOrg) {
        throw new Error('Workspace switch failed membership verification.');
      }

      setMemberships(verified.memberships);
      onSessionVerified(nextUser);
      onNotify('success', `Active workspace switched (${nextUser.workspaceName || targetOrg}).`);
    } catch (err: any) {
      // Fail closed: clear stale workspace display on error
      setSelectedOrgId('');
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
    if (!isVerifiedOwner || !user.organizationId) {
      onNotify('error', 'Only a verified workspace owner can invite members.');
      return;
    }
    setInviting(true);
    setAccessError(null);
    try {
      const res = await inviteWorkspaceMemberByEmail(
        user.id,
        user.organizationId,
        inviteEmail,
        inviteRole
      );
      setOrgMembers(res.members);
      setInviteEmail('');
      onNotify('success', `Invited member as ${inviteRole} in verified organization.`);
    } catch (err: any) {
      const msg = err?.message || 'Unable to invite workspace member.';
      setAccessError(msg);
      onNotify('error', msg);
    } finally {
      setInviting(false);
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
              disabled={switchingWorkspace || !selectedOrgId}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              {switchingWorkspace ? 'Verifying & Switching...' : 'Switch Workspace'}
            </button>
          </form>
        )}
      </div>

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
                Adds existing users directly to <span className="font-mono">organization_members</span> via <span className="font-mono">add_member_by_email</span> with duplicate checks.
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
                disabled={inviting}
                className="w-full px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {inviting ? 'Inviting...' : 'Invite'}
              </button>
            </div>
          </form>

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
