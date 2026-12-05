import React, { useCallback, useEffect, useState } from 'react';
import { normalizeOrganizationRole, resolveAuthorization, supabase, type AuthorizationContext, type SupabaseProfileRow } from '../lib/supabaseClient';
import type { UserSession } from '../types/propertyReceipt';

type WorkspaceRole = 'owner' | 'manager' | 'contributor' | 'viewer';
type MembershipRow = { organization_id: string; role: string; user_id?: string };
const ROLES: WorkspaceRole[] = ['owner', 'manager', 'contributor', 'viewer'];
const ASSIGNABLE_ROLES: WorkspaceRole[] = ['manager', 'contributor', 'viewer'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  user: UserSession;
  onWorkspaceChanged: (profile: SupabaseProfileRow, authorization: AuthorizationContext) => void | Promise<void>;
  onWorkspaceBlocked: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const WorkspaceAccessControls: React.FC<Props> = ({ user, onWorkspaceChanged, onWorkspaceBlocked, onNotify }) => {
  const [memberships, setMemberships] = useState<MembershipRow[]>([]);
  const [directory, setDirectory] = useState<MembershipRow[]>([]);
  const [activeOrg, setActiveOrg] = useState('');
  const [activeRole, setActiveRole] = useState<WorkspaceRole | null>(null);
  const [selectedOrg, setSelectedOrg] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('contributor');
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');

  const refreshDirectory = useCallback(async (orgId: string) => {
    if (!UUID.test(orgId)) throw new Error('The active organization ID is invalid.');
    const { data, error } = await supabase.from('organization_members').select('user_id,role').eq('organization_id', orgId);
    if (error) throw new Error(error.message || 'Unable to refresh organization membership.');
    setDirectory((data || []).filter(row => typeof row.user_id === 'string' && normalizeOrganizationRole(row.role)));
  }, []);

  const refreshAccess = useCallback(async () => {
    if (!user?.id || user.authProvider !== 'supabase') return;
    setLoading(true);
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw new Error(sessionError.message || 'Unable to verify the signed-in session.');
      if (session?.session?.user?.id !== user.id) throw new Error('The active Supabase session does not match this user.');
      const { data: profile, error: profileError } = await supabase.from('profiles').select('organization_id').eq('id', user.id).maybeSingle();
      if (profileError) throw new Error(profileError.message || 'Unable to load the active profile workspace.');
      const { data: rows, error: memberError } = await supabase.from('organization_members').select('organization_id,role').eq('user_id', user.id);
      if (memberError) throw new Error(memberError.message || 'Unable to load verified workspace memberships.');
      const verified = (rows || []).filter(row => typeof row.organization_id === 'string' && UUID.test(row.organization_id) && ROLES.includes(row.role as WorkspaceRole));
      const orgId = typeof profile?.organization_id === 'string' ? profile.organization_id : '';
      const current = verified.find(row => row.organization_id === orgId);
      const authz = await resolveAuthorization(user.id);
      setMemberships(verified);
      setActiveOrg(orgId);
      setActiveRole(current ? normalizeOrganizationRole(current.role) : null);
      setSelectedOrg(orgId || verified[0]?.organization_id || '');
      if (current && authz.organizationId === orgId && authz.organizationRole === current.role) await refreshDirectory(orgId);
      else setDirectory([]);
    } catch (error: any) {
      setNotice(error?.message || 'Workspace access could not be verified.');
      setMemberships([]);
      setDirectory([]);
      setActiveRole(null);
    } finally {
      setLoading(false);
    }
  }, [user?.id, user?.authProvider, refreshDirectory]);

  useEffect(() => { refreshAccess(); }, [refreshAccess]);

  const switchWorkspace = async () => {
    const target = selectedOrg.trim();
    if (!UUID.test(target)) return setNotice('Select a valid workspace before switching.');
    const candidate = memberships.find(row => row.organization_id === target);
    if (!candidate || !normalizeOrganizationRole(candidate.role)) return setNotice('Switch blocked: no valid organization_members membership exists for this workspace.');
    setSwitching(true);
    setNotice('');
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw new Error(sessionError.message || 'Unable to verify the signed-in session.');
      if (session?.session?.user?.id !== user.id) throw new Error('The active Supabase session does not match this user.');
      const { error: rpcError } = await supabase.rpc('set_active_workspace', { p_org: target });
      if (rpcError) throw new Error(rpcError.message || 'The database rejected the workspace switch.');
      const { data: profile, error: profileError } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
      if (profileError) throw new Error(profileError.message || 'Unable to re-fetch the active profile.');
      if (!profile || profile.organization_id !== target) throw new Error('Switch could not be verified against profiles.organization_id.');
      const { data: membership, error: membershipError } = await supabase.from('organization_members').select('role').eq('organization_id', target).eq('user_id', user.id).maybeSingle();
      if (membershipError) throw new Error(membershipError.message || 'Unable to re-fetch workspace membership.');
      const verifiedRole = normalizeOrganizationRole(membership?.role);
      if (!verifiedRole) throw new Error('Switch blocked: no valid organization_members membership exists for the selected workspace.');
      const authorization = await resolveAuthorization(user.id);
      if (authorization.organizationId !== target || authorization.organizationRole !== verifiedRole) throw new Error('Switch blocked: refreshed authorization does not match the selected workspace membership.');
      await onWorkspaceChanged(profile as SupabaseProfileRow, authorization);
      await refreshAccess();
      onNotify('success', 'Active workspace switched and membership verified.');
    } catch (error: any) {
      const { data: latestProfile, error: latestProfileError } = await supabase.from('profiles').select('organization_id').eq('id', user.id).maybeSingle();
      if (latestProfileError || !latestProfile || latestProfile.organization_id !== activeOrg) onWorkspaceBlocked();
      setNotice(error?.message || 'Workspace switch failed closed.');
      onNotify('error', error?.message || 'Workspace switch failed closed.');
      await refreshAccess();
    } finally {
      setSwitching(false);
    }
  };

  const verifyEmailMembership = async (targetEmail: string, orgId: string) => {
    const { data: profile, error: profileError } = await supabase.from('profiles').select('id,email').eq('email', targetEmail).maybeSingle();
    if (profileError) throw new Error(profileError.message || 'Unable to verify the member profile.');
    if (!profile?.id) return null;
    const { data: membership, error: membershipError } = await supabase.from('organization_members').select('role').eq('organization_id', orgId).eq('user_id', profile.id).maybeSingle();
    if (membershipError) throw new Error(membershipError.message || 'Unable to verify the member workspace membership.');
    return membership ? { role: normalizeOrganizationRole(membership.role) } : null;
  };

  const addMember = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!EMAIL.test(normalizedEmail) || normalizedEmail.length > 254) return setNotice('Enter a valid email address (maximum 254 characters).');
    if (!UUID.test(activeOrg) || (activeRole !== 'owner' && activeRole !== 'manager')) return setNotice('Member addition requires a verified active workspace and owner/manager membership.');
    if (!ASSIGNABLE_ROLES.includes(role)) return setNotice('Select a valid member role.');
    setAdding(true);
    setNotice('');
    try {
      const before = await verifyEmailMembership(normalizedEmail, activeOrg);
      if (before?.role) {
        setNotice('Already a workspace member with role: ' + before.role + '.');
        await refreshDirectory(activeOrg);
        return;
      }
      const { error: rpcError } = await supabase.rpc('add_member_by_email', { p_org: activeOrg, p_email: normalizedEmail, p_role: role });
      if (rpcError) {
        const afterError = await verifyEmailMembership(normalizedEmail, activeOrg).catch(() => null);
        if (afterError?.role) {
          setNotice('Already a workspace member with role: ' + afterError.role + '.');
          await refreshDirectory(activeOrg);
          return;
        }
        throw new Error(rpcError.message || 'The database rejected the member addition.');
      }
      await refreshDirectory(activeOrg);
      const after = await verifyEmailMembership(normalizedEmail, activeOrg);
      setEmail('');
      if (after?.role === role) {
        setNotice('Added ' + normalizedEmail + ' as ' + role + '.');
        onNotify('success', 'Added ' + normalizedEmail + ' to the active workspace.');
      } else if (after?.role) {
        setNotice('Already a workspace member with role: ' + after.role + '. No role change was assumed.');
      } else {
        setNotice('The RPC completed, but this client could not verify a matching profile and organization_members row. No success is claimed.');
      }
    } catch (error: any) {
      setNotice(error?.message || 'Member addition failed.');
      onNotify('error', error?.message || 'Member addition failed.');
    } finally {
      setAdding(false);
    }
  };

  if (user?.authProvider !== 'supabase') return null;
  const canAdd = activeRole === 'owner';
  return <div className="relative">
    <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold whitespace-nowrap cursor-pointer">
      {loading ? 'Checking workspace…' : activeRole ? 'Workspace · ' + activeRole : 'Workspace access'}
    </button>
    {expanded && <div className="absolute right-0 top-full mt-2 z-50 w-[min(92vw,390px)] p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl space-y-3">
      <div><h3 className="text-sm font-bold">Workspace access</h3><p className="text-[11px] text-slate-500 break-all">{activeOrg ? 'Active organization: ' + activeOrg : 'No verified active organization membership.'}</p></div>
      {memberships.length > 0 && <div className="flex gap-2">
        <select value={selectedOrg} onChange={e => setSelectedOrg(e.target.value)} disabled={switching || loading} aria-label="Select workspace" className="min-w-0 flex-1 px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-800 text-xs">
          {memberships.map(row => <option key={row.organization_id} value={row.organization_id}>{row.organization_id} · {row.role}</option>)}
        </select>
        <button type="button" onClick={switchWorkspace} disabled={switching || loading || selectedOrg === activeOrg} className="px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">{switching ? 'Switching…' : 'Switch'}</button>
      </div>}
      {canAdd && <form onSubmit={addMember} className="border-t pt-3 space-y-2">
        <h4 className="text-xs font-bold">Add workspace member</h4>
        <input type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="Existing account email" aria-label="Member email" className="w-full px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-800 text-xs" />
        <div className="flex gap-2">
          <select value={role} onChange={e => setRole(e.target.value as WorkspaceRole)} aria-label="New workspace member role" className="min-w-0 flex-1 px-3 py-2 rounded-xl border bg-slate-50 dark:bg-slate-800 text-xs">
            <option value="manager">manager</option><option value="contributor">contributor</option><option value="viewer">viewer</option>
          </select>
          <button type="submit" disabled={adding || loading} className="px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">{adding ? 'Adding…' : 'Add member'}</button>
        </div>
        <p className="text-[10px] text-slate-500">Adds an existing account; it does not create an Auth account.</p>
      </form>}
      <div className="border-t pt-3">
        <div className="flex items-center justify-between"><h4 className="text-xs font-bold">Membership directory ({directory.length})</h4><button type="button" onClick={() => refreshDirectory(activeOrg).catch(e => setNotice(e?.message || 'Unable to refresh membership directory.'))} disabled={!activeOrg || loading} className="text-[11px] font-semibold text-blue-600">Refresh</button></div>
        <ul className="mt-2 max-h-28 overflow-y-auto space-y-1">{directory.map(row => <li key={row.user_id} className="flex justify-between gap-2 text-[10px]"><span className="font-mono truncate">{row.user_id}</span><span>{row.role}</span></li>)}</ul>
      </div>
      {notice && <p role="status" className="text-[11px] text-amber-700 break-words">{notice}</p>}
      <button type="button" onClick={refreshAccess} className="text-[11px] font-semibold text-slate-500">Refresh workspace access</button>
    </div>}
  </div>;
};
