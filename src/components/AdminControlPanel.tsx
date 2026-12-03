import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  History,
  MessageSquare,
  RefreshCw,
  Shield,
  UserPlus,
  X
} from 'lucide-react';
import {
  evaluateAdminFlags,
  fetchAllProfiles,
  fetchTesterFeedback,
  isAdminRole,
  isSuperAdminRole,
  normalizeAppRole,
  resolveSubscriptionTier,
  supabase,
  SUPABASE_SETUP_SQL,
  updateProfileRoleAndTier,
  verifySupabaseSchemaHealth,
  type SchemaTableCheckResult,
  type SupabaseProfileRow
} from '../lib/supabaseClient';
import type { AuditLoggerService } from '../services/auditLogger';
import { propertyApi } from '../services/propertyApi';
import type {
  AuditEventPayload,
  PrivilegeKey,
  RbacDirectoryUser,
  UserSession
} from '../types/propertyReceipt';
import {
  ALL_PRIVILEGES,
  hasPrivilege,
  PRIVILEGE_METADATA,
  ROLE_PRESETS
} from '../utils/privileges';

const SUPABASE_ROLE_OPTIONS = [
  { value: 'super_admin', label: 'super_admin (Full Enterprise + Master Admin)' },
  { value: 'admin', label: 'admin (Master Admin + User Directory)' },
  { value: 'owner', label: 'owner (Workspace Owner + Approvals)' },
  { value: 'manager', label: 'manager (Manager + Approvals)' },
  { value: 'member', label: 'member (Standard Entry Only)' },
  { value: 'viewer', label: 'viewer (Read-Only)' }
];

const SUBSCRIPTION_TIER_OPTIONS = ['Free Tier', 'Pro Tier', 'Enterprise Tier'];

function privilegesForAppRole(rawRole: string): PrivilegeKey[] {
  const r = normalizeAppRole(rawRole);
  if (r === 'super_admin' || r === 'admin' || r === 'main_admin' || r === 'owner') {
    return [...ALL_PRIVILEGES];
  }
  if (r === 'manager') {
    return ['receipt:create', 'receipt:dispatch', 'receipt:edit_data', 'template:customize', 'audit:view'];
  }
  if (r === 'member') {
    return ['receipt:create', 'receipt:dispatch'];
  }
  return [];
}

interface AdminControlPanelProps {
  token: string;
  user: UserSession;
  auditLogger: AuditLoggerService;
  onCurrentUserUpdated: (updatedUser: RbacDirectoryUser) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const AdminControlPanel: React.FC<AdminControlPanelProps> = ({
  token,
  user,
  auditLogger,
  onCurrentUserUpdated,
  onNotify
}) => {
  const isSuperAdmin = Boolean(
    user &&
      !user.isDemo &&
      String(user.role || '').trim().toLowerCase() === 'super_admin'
  );
  const canManageRoles = isSuperAdmin && hasPrivilege(user, 'admin:manage_roles');
  const canViewAudit = isSuperAdmin && hasPrivilege(user, 'audit:view');

  const [tab, setTab] = useState<'roles' | 'audit' | 'feedback'>(canManageRoles ? 'roles' : 'audit');

  // Supabase SQL & Tester Feedback state
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [checkingSchema, setCheckingSchema] = useState(false);
  const [schemaResults, setSchemaResults] = useState<{
    checkedAt: string;
    readyCount: number;
    totalCount: number;
    results: SchemaTableCheckResult[];
  } | null>(null);
  const [feedbackRows, setFeedbackRows] = useState<any[]>([]);
  const [loadingFeedback, setLoadingFeedback] = useState(false);

  // RBAC & Supabase Directory state
  const [directoryUsers, setDirectoryUsers] = useState<RbacDirectoryUser[]>([]);
  const [supabaseProfilesById, setSupabaseProfilesById] = useState<Record<string, SupabaseProfileRow>>({});
  const [isSupabaseDirectory, setIsSupabaseDirectory] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [editSupaRole, setEditSupaRole] = useState('owner');
  const [editSupaTier, setEditSupaTier] = useState('Free Tier');
  const [editRolesText, setEditRolesText] = useState('');
  const [editRespText, setEditRespText] = useState('');
  const [editPrivileges, setEditPrivileges] = useState<PrivilegeKey[]>([]);
  const [savingRbac, setSavingRbac] = useState(false);

  // Add Member Modal
  const [showAddUser, setShowAddUser] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPresetId, setNewPresetId] = useState('leasing_coordinator');
  const [creatingUser, setCreatingUser] = useState(false);

  // Audit Log state
  const [auditEvents, setAuditEvents] = useState<AuditEventPayload[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [actionFilter, setActionFilter] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [offlinePendingCount, setOfflinePendingCount] = useState<number>(() => auditLogger.getOfflineQueue().length);

  const loadDirectoryUsers = async () => {
    if (!isSuperAdmin || !canManageRoles) return;
    setLoadingUsers(true);
    try {
      const { data: sessData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const adminFlags = evaluateAdminFlags(
        { role: user.role || user.supabaseRole },
        { user_metadata: user.user_metadata || sessData?.session?.user?.user_metadata }
      );
      const hasAdminAuthority = Boolean(
        user.isSuperAdmin ||
          user.isAdmin ||
          user.isMainAdmin ||
          adminFlags.isSuperAdmin ||
          adminFlags.isAdmin ||
          isAdminRole(user.role || user.supabaseRole)
      );
      if (sessData?.session?.user && hasAdminAuthority) {
        const profiles = await fetchAllProfiles();
        const byId: Record<string, SupabaseProfileRow> = {};
        const mapped: RbacDirectoryUser[] = profiles.map(p => {
          byId[p.id] = p;
          const appRole = normalizeAppRole(p.role);
          const resolvedTier = resolveSubscriptionTier(appRole, p.subscription_tier);
          const elevated = isSuperAdminRole(appRole) || isAdminRole(appRole);
          return {
            id: p.id,
            name: p.full_name || p.email?.split('@')[0] || 'User',
            email: p.email || '',
            baseRole: appRole,
            role: appRole,
            supabaseRole: p.role || appRole,
            subscription_tier: resolvedTier,
            tier: resolvedTier,
            status: 'active',
            roles: [appRole, resolvedTier],
            responsibilities: [
              `Property Role: ${p.property_role || 'tenant'}`,
              p.organization_id ? `Org: ${p.organization_id}` : ''
            ].filter(Boolean),
            privileges: privilegesForAppRole(appRole),
            isPrimary: appRole === 'owner' || elevated,
            isMainAdmin: elevated,
            isSuperAdmin: elevated,
            isAdmin: elevated
          };
        });
        setIsSupabaseDirectory(true);
        setSupabaseProfilesById(byId);
        setDirectoryUsers(mapped);
        if (mapped.length > 0) {
          const target = mapped.find(u => u.id === selectedUserId) || mapped[0];
          selectUserForEdit(target, byId);
        }
        return;
      }

      setIsSupabaseDirectory(false);
      const res = await propertyApi.fetchRbacUsers(token);
      setDirectoryUsers(res.users);
      if (res.users.length > 0 && !selectedUserId) {
        selectUserForEdit(res.users[0]);
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to load workspace user directory.');
    } finally {
      setLoadingUsers(false);
    }
  };

  const loadAuditHistory = async () => {
    if (!isSuperAdmin || !canViewAudit) return;
    setLoadingAudit(true);
    try {
      const events = await auditLogger.fetchHistory({
        action: actionFilter,
        search: auditSearch,
        limit: 120
      });
      setAuditEvents(events);
      setOfflinePendingCount(auditLogger.getOfflineQueue().length);
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to load audit log history.');
    } finally {
      setLoadingAudit(false);
    }
  };

  const loadFeedback = async () => {
    if (!isSuperAdmin) return;
    setLoadingFeedback(true);
    try {
      const rows = await fetchTesterFeedback();
      setFeedbackRows(rows);
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to load tester feedback from Supabase.');
    } finally {
      setLoadingFeedback(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      setCopiedSql(true);
      onNotify('success', 'Supabase SQL Setup Script copied to clipboard.');
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      onNotify('error', 'Clipboard copy failed — select and copy manually.');
    }
  };

  const handleVerifySchema = async () => {
    setCheckingSchema(true);
    try {
      const report = await verifySupabaseSchemaHealth();
      setSchemaResults(report);
      if (report.readyCount === report.totalCount) {
        onNotify('success', `All ${report.totalCount} core Supabase tables verified.`);
      } else {
        onNotify('error', `${report.readyCount}/${report.totalCount} core tables ready — run the SQL script in Supabase SQL Editor.`);
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to verify schema status.');
    } finally {
      setCheckingSchema(false);
    }
  };

  useEffect(() => {
    if (canManageRoles) loadDirectoryUsers();
    if (canViewAudit) loadAuditHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageRoles, canViewAudit]);

  const selectUserForEdit = (u: RbacDirectoryUser, profilesMapOverride?: Record<string, SupabaseProfileRow>) => {
    setSelectedUserId(u.id);
    const profMap = profilesMapOverride || supabaseProfilesById;
    const sbProf = profMap[u.id];
    if (sbProf) {
      const normRole = normalizeAppRole(sbProf.role);
      setEditSupaRole(normRole === 'main_admin' ? 'super_admin' : normRole);
      setEditSupaTier(sbProf.subscription_tier || 'Free Tier');
    }
    setEditRolesText(u.roles.join(', '));
    setEditRespText(u.responsibilities.join('\n'));
    setEditPrivileges([...u.privileges]);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = ROLE_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    setEditRolesText(preset.roles.join(', '));
    setEditRespText(preset.responsibilities.join('\n'));
    setEditPrivileges([...preset.privileges]);
  };

  const togglePrivilege = (priv: PrivilegeKey) => {
    setEditPrivileges(prev =>
      prev.includes(priv) ? prev.filter(p => p !== priv) : [...prev, priv]
    );
  };

  const handleSaveUserRbac = async () => {
    if (!isSuperAdmin || !selectedUserId) return;
    setSavingRbac(true);
    try {
      if (isSupabaseDirectory) {
        const updatedProfile = await updateProfileRoleAndTier(selectedUserId, {
          role: editSupaRole,
          subscription_tier: editSupaTier
        });
        const normRole = normalizeAppRole(updatedProfile.role);
        const resolvedTier = resolveSubscriptionTier(normRole, updatedProfile.subscription_tier);
        const updatedDirectoryUser: RbacDirectoryUser = {
          id: updatedProfile.id,
          name: updatedProfile.full_name || updatedProfile.email?.split('@')[0] || 'User',
          email: updatedProfile.email || '',
          baseRole: normRole,
          role: normRole,
          supabaseRole: updatedProfile.role || normRole,
          subscription_tier: resolvedTier,
          tier: resolvedTier,
          status: 'active',
          roles: [normRole, resolvedTier],
          responsibilities: [
            `Property Role: ${updatedProfile.property_role || 'tenant'}`,
            updatedProfile.organization_id ? `Org: ${updatedProfile.organization_id}` : ''
          ].filter(Boolean),
          privileges: privilegesForAppRole(normRole),
          isPrimary: normRole === 'owner' || isSuperAdminRole(normRole) || isAdminRole(normRole),
          isMainAdmin: isSuperAdminRole(normRole) || isAdminRole(normRole),
          isSuperAdmin: isSuperAdminRole(normRole) || isAdminRole(normRole),
          isAdmin: isSuperAdminRole(normRole) || isAdminRole(normRole)
        };
        setSupabaseProfilesById(prev => ({ ...prev, [updatedProfile.id]: updatedProfile }));
        setDirectoryUsers(prev => prev.map(u => (u.id === updatedProfile.id ? updatedDirectoryUser : u)));
        setEditSupaRole(normRole === 'main_admin' ? 'super_admin' : normRole);
        setEditSupaTier(resolvedTier);
        setEditRolesText(updatedDirectoryUser.roles.join(', '));
        setEditPrivileges(updatedDirectoryUser.privileges);
        if (updatedProfile.id === user.id) {
          onCurrentUserUpdated(updatedDirectoryUser);
        }
        onNotify('success', `Updated Supabase profile role (${normRole}) and tier (${resolvedTier}) for ${updatedDirectoryUser.name}.`);
        return;
      }

      const roles = editRolesText
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const responsibilities = editRespText
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);

      const res = await propertyApi.updateUserRbac(token, selectedUserId, {
        roles: roles.length > 0 ? roles : ['Team Member'],
        responsibilities,
        privileges: editPrivileges
      });

      setDirectoryUsers(prev => prev.map(u => (u.id === res.user.id ? res.user : u)));
      if (res.user.id === user.id) {
        onCurrentUserUpdated(res.user);
      }
      if (canViewAudit) {
        await loadAuditHistory();
      }
      onNotify('success', `Updated roles and privileges for ${res.user.name}.`);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to update user privileges.');
    } finally {
      setSavingRbac(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setCreatingUser(true);
    try {
      const preset = ROLE_PRESETS.find(p => p.id === newPresetId) || ROLE_PRESETS[2];
      const res = await propertyApi.createRbacUser(token, {
        name: newName.trim(),
        email: newEmail.trim(),
        password: newPassword,
        roles: preset.roles,
        responsibilities: preset.responsibilities,
        privileges: preset.privileges
      });
      setDirectoryUsers(prev => [...prev, res.user]);
      selectUserForEdit(res.user);
      setShowAddUser(false);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      if (canViewAudit) await loadAuditHistory();
      onNotify('success', `Provisioned account for ${res.user.name}.`);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to create team member.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleFlushQueue = async () => {
    const outcome = await auditLogger.flushOfflineQueue();
    setOfflinePendingCount(outcome.remaining);
    if (outcome.flushed > 0) {
      onNotify('success', `Synced ${outcome.flushed} offline audit event(s).`);
      await loadAuditHistory();
    } else {
      onNotify('error', outcome.remaining > 0 ? 'Some offline events could not be synced yet.' : 'Queue is empty.');
    }
  };

  const selectedTargetUser = directoryUsers.find(u => u.id === selectedUserId) || null;

  if (!isSuperAdmin) {
    return null;
  }

  return (
    <div className="space-y-6">
      {/* Admin Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
        <div className="flex items-center gap-2">
          {canManageRoles && (
            <button
              type="button"
              onClick={() => setTab('roles')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                tab === 'roles'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Roles &amp; Privileges</span>
            </button>
          )}
          {canViewAudit && (
            <button
              type="button"
              onClick={() => {
                setTab('audit');
                loadAuditHistory();
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                tab === 'audit'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Audit Log History</span>
            </button>
          )}
          {(canManageRoles || canViewAudit) && (
            <button
              type="button"
              onClick={() => {
                setTab('feedback');
                loadFeedback();
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                tab === 'feedback'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Tester Feedback</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {offlinePendingCount > 0 && (
            <button
              type="button"
              onClick={handleFlushQueue}
              className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold cursor-pointer"
            >
              Sync {offlinePendingCount} Queued Event(s)
            </button>
          )}
          {canManageRoles && (
            <button
              type="button"
              onClick={() => setShowSqlModal(true)}
              className="px-3.5 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>SQL Setup Script</span>
            </button>
          )}
          {tab === 'roles' && canManageRoles && (
            <button
              type="button"
              onClick={() => setShowAddUser(true)}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Provision Team User</span>
            </button>
          )}
        </div>
      </div>

      {/* Tab 1: Roles & Privileges Assignment */}
      {tab === 'roles' && canManageRoles && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Workspace Accounts ({directoryUsers.length})
              </h4>
              <button
                type="button"
                onClick={loadDirectoryUsers}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[540px] overflow-y-auto">
              {directoryUsers.map(u => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => selectUserForEdit(u)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    u.id === selectedUserId
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{u.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">{u.email}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                        {u.roles.join(' • ')}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {u.privileges.length}/{ALL_PRIVILEGES.length} privs
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
            {selectedTargetUser ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <h4 className="text-base font-bold text-slate-900 dark:text-white">
                      {selectedTargetUser.name}
                    </h4>
                    <p className="font-mono text-[11px] text-slate-500">
                      {selectedTargetUser.id} • {selectedTargetUser.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingRbac}
                    onClick={handleSaveUserRbac}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    {savingRbac ? 'Saving...' : 'Save Privileges'}
                  </button>
                </div>

                {isSupabaseDirectory ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Supabase Profile Role
                      </label>
                      <select
                        value={editSupaRole}
                        onChange={e => {
                          const nextRole = e.target.value;
                          setEditSupaRole(nextRole);
                          setEditPrivileges(privilegesForAppRole(nextRole));
                          setEditRolesText(`${nextRole}, ${editSupaTier}`);
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                      >
                        {SUPABASE_ROLE_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Subscription Tier
                      </label>
                      <select
                        value={editSupaTier}
                        onChange={e => {
                          const nextTier = e.target.value;
                          setEditSupaTier(nextTier);
                          setEditRolesText(`${editSupaRole}, ${nextTier}`);
                        }}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                      >
                        {SUBSCRIPTION_TIER_OPTIONS.map(tierOpt => (
                          <option key={tierOpt} value={tierOpt}>
                            {tierOpt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Role Presets */}
                    <div className="space-y-2">
                      <label className="block font-semibold text-slate-600 dark:text-slate-400">Quick Role Presets</label>
                      <div className="flex flex-wrap gap-2">
                        {ROLE_PRESETS.map(preset => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleApplyPreset(preset.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
                          >
                            {preset.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Assigned Roles (comma separated)
                        </label>
                        <input
                          type="text"
                          value={editRolesText}
                          onChange={e => setEditRolesText(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Responsibilities (one per line)
                        </label>
                        <textarea
                          rows={3}
                          value={editRespText}
                          onChange={e => setEditRespText(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* Granular 6-Privilege Matrix */}
                <div className="space-y-2">
                  <p className="font-semibold text-slate-600 dark:text-slate-400">Granular Privilege Matrix</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {ALL_PRIVILEGES.map(priv => {
                      const meta = PRIVILEGE_METADATA[priv];
                      const active = editPrivileges.includes(priv);
                      return (
                        <label
                          key={priv}
                          className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 transition-colors ${
                            active
                              ? 'border-blue-300 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => togglePrivilege(priv)}
                            className="mt-0.5 w-4 h-4 accent-blue-600"
                          />
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{meta.label}</p>
                            <p className="font-mono text-[10px] text-blue-600 dark:text-blue-400">{priv}</p>
                            <p className="text-[11px] text-slate-500 mt-1">{meta.description}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-slate-500">Select an account from the list to inspect or update privileges.</p>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Audit Log History */}
      {tab === 'audit' && canViewAudit && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={auditSearch}
                onChange={e => setAuditSearch(e.target.value)}
                placeholder="Search actor, target ID, event ID..."
                className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <select
                value={actionFilter}
                onChange={e => setActionFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
              >
                <option value="ALL">ALL ACTIONS</option>
                <option value="RECEIPT_CREATED">RECEIPT_CREATED</option>
                <option value="RECEIPT_DISPATCHED">RECEIPT_DISPATCHED</option>
                <option value="RECEIPT_EDITED">RECEIPT_EDITED</option>
                <option value="RECEIPT_DELETED">RECEIPT_DELETED</option>
                <option value="CONTRACT_CREATED">CONTRACT_CREATED</option>
                <option value="CONTRACT_UPDATED">CONTRACT_UPDATED</option>
                <option value="CONTRACT_DELETED">CONTRACT_DELETED</option>
                <option value="CONTRACT_TEMPLATE_UPDATED">CONTRACT_TEMPLATE_UPDATED</option>
                <option value="TEMPLATE_UPDATED">TEMPLATE_UPDATED</option>
                <option value="ROLE_MODIFIED">ROLE_MODIFIED</option>
              </select>
              <button
                type="button"
                onClick={loadAuditHistory}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {auditEvents.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No audit log events recorded matching the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="text-left py-2.5 px-4 font-semibold">Timestamp</th>
                    <th className="text-left py-2.5 px-4 font-semibold">Action</th>
                    <th className="text-left py-2.5 px-4 font-semibold">Actor</th>
                    <th className="text-left py-2.5 px-4 font-semibold">Target</th>
                    <th className="text-right py-2.5 px-4 font-semibold">Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {auditEvents.map(ev => {
                    const expanded = expandedEventId === ev.eventId;
                    return (
                      <React.Fragment key={ev.eventId}>
                        <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                            {new Date(ev.timestamp).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                            {ev.action}
                          </td>
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">{ev.actor?.userName}</p>
                            <p className="text-[10px] font-mono text-slate-500">
                              {ev.actor?.roles?.join(', ')} ({ev.actor?.userId})
                            </p>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {ev.targetId}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setExpandedEventId(expanded ? null : ev.eventId)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-[11px] cursor-pointer"
                            >
                              {expanded ? 'Hide Diff' : 'View Diff'}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                            <td colSpan={5} className="p-4">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
                                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                                  <p className="font-bold text-slate-500 mb-1">BEFORE</p>
                                  <pre className="whitespace-pre-wrap break-all text-slate-700 dark:text-slate-300">
                                    {ev.changes?.before ? JSON.stringify(ev.changes.before, null, 2) : 'null'}
                                  </pre>
                                </div>
                                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                                  <p className="font-bold text-slate-500 mb-1">AFTER</p>
                                  <pre className="whitespace-pre-wrap break-all text-slate-700 dark:text-slate-300">
                                    {ev.changes?.after ? JSON.stringify(ev.changes.after, null, 2) : 'null'}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Tester Feedback Queue */}
      {tab === 'feedback' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Multi-User Tester Feedback &amp; Bug Reports
              </h4>
              <p className="text-[11px] text-slate-500">
                Submissions stored in Supabase <span className="font-mono">tester_feedback</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={loadFeedback}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFeedback ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
          {feedbackRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No tester feedback submitted yet, or Supabase SQL setup has not been applied.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {feedbackRows.map(row => (
                <div key={row.id} className="p-4 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] uppercase">
                        {row.feedback_type || 'bug'}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">{row.title}</span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">
                      {row.created_at ? new Date(row.created_at).toLocaleString() : ''}
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{row.description}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Reporter: {row.user_email || 'Anonymous'} • Page: {row.page_context || '/'} • Status: {row.status || 'open'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Supabase SQL Setup Script Modal */}
      {showSqlModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setShowSqlModal(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  Supabase PostgreSQL Schema, RLS &amp; RPC Setup Script
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Run once in Supabase Dashboard &rarr; SQL Editor to provision organizations, profiles, payment_accounts, transactions, inventory_items, rental_contracts, vehicles, whatsapp_checklists, tester_feedback, RLS policies, and triggers.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleVerifySchema}
                  disabled={checkingSchema}
                  className="px-3.5 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-blue-700 dark:text-blue-300 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Database className={`w-3.5 h-3.5 ${checkingSchema ? 'animate-pulse' : ''}`} />
                  <span>{checkingSchema ? 'Checking...' : 'Verify Schema Status'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSql ? 'Copied' : 'Copy SQL'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSqlModal(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {schemaResults && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    Schema Health: {schemaResults.readyCount}/{schemaResults.totalCount} core tables ready
                  </span>
                  <span className="font-mono text-slate-400">
                    {new Date(schemaResults.checkedAt).toLocaleTimeString()}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 font-mono text-[11px]">
                  {schemaResults.results.map(item => (
                    <div
                      key={item.table}
                      title={item.detail}
                      className={`px-2.5 py-1 rounded-lg flex items-center justify-between gap-2 ${
                        item.status === 'ready'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : item.status === 'restricted'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                      }`}
                    >
                      <span className="font-bold truncate">{item.table}</span>
                      <span className="text-[10px] shrink-0">
                        {item.status === 'missing' ? 'Missing' : 'OK'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <pre className="flex-1 overflow-auto p-4 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[11px] leading-relaxed select-all">
              {SUPABASE_SETUP_SQL}
            </pre>
          </div>
        </div>
      )}

      {/* Provision Team User Modal */}
      {showAddUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setShowAddUser(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">Provision Team User</h4>
              <button
                type="button"
                onClick={() => setShowAddUser(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={e => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Initial Strong Password</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Min 8 chars, upper, lower, digit, symbol"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Role Preset</label>
                <select
                  value={newPresetId}
                  onChange={e => setNewPresetId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                >
                  {ROLE_PRESETS.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddUser(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  {creatingUser ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
