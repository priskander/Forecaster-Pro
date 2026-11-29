import type {
  AuditEventPayload,
  DispatchChannel,
  LandlordProfile,
  LeaseContractRecord,
  LeaseContractTemplate,
  PrivilegeKey,
  PropertyReceipt,
  PropertyUnit,
  PropertyWorkspace,
  RbacDirectoryUser,
  ReceiptTemplateConfig,
  TenantProfile,
  UserSession
} from '../types/propertyReceipt';

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined)
  };
  if (token && token !== '__cookie__') {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const propertyApi = {
  getSystemStatus() {
    return requestJson<{ ok: boolean; demoModeEnabled: boolean; emailConfigured: boolean }>(
      '/api/public/system-status'
    );
  },

  login(email: string, password: string) {
    return requestJson<{ ok: boolean; token: string; user: UserSession; message?: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password })
      }
    );
  },

  register(name: string, email: string, password: string) {
    return requestJson<{ ok: boolean; token: string; user: UserSession; message?: string }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ name, email, password, propertyRole: 'landlord' })
      }
    );
  },

  demoLogin() {
    return requestJson<{ ok: boolean; token: string; user: UserSession }>(
      '/api/auth/demo-login',
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  fetchCurrentUser(token: string) {
    return requestJson<{ ok: boolean; user: UserSession }>(
      '/api/auth/me',
      { method: 'GET' },
      token
    );
  },

  logout(token: string) {
    return requestJson<{ ok: boolean }>(
      '/api/auth/logout',
      { method: 'POST', body: JSON.stringify({}) },
      token
    );
  },

  fetchWorkspace(token: string) {
    return requestJson<{
      ok: boolean;
      workspace: PropertyWorkspace;
      rbac: { roles: string[]; responsibilities: string[]; privileges: PrivilegeKey[] };
    }>('/api/property-suite/workspace', { method: 'GET' }, token);
  },

  updateLandlord(token: string, payload: Partial<LandlordProfile>) {
    return requestJson<{ ok: boolean; landlord: LandlordProfile }>(
      '/api/property-suite/landlord',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  createTenant(token: string, payload: Partial<TenantProfile>) {
    return requestJson<{ ok: boolean; tenant: TenantProfile }>(
      '/api/property-suite/tenants',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateTenant(token: string, id: string, payload: Partial<TenantProfile>) {
    return requestJson<{ ok: boolean; tenant: TenantProfile }>(
      `/api/property-suite/tenants/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteTenant(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string }>(
      `/api/property-suite/tenants/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  updateContractTemplate(token: string, payload: Partial<LeaseContractTemplate>) {
    return requestJson<{ ok: boolean; contractTemplate: LeaseContractTemplate; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/contract-template',
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  createContract(token: string, payload: Partial<LeaseContractRecord>) {
    return requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/contracts',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateContract(token: string, id: string, payload: Partial<LeaseContractRecord>) {
    return requestJson<{ ok: boolean; contract: LeaseContractRecord; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/contracts/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteContract(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/contracts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  createProperty(token: string, payload: Partial<PropertyUnit>) {
    return requestJson<{ ok: boolean; property: PropertyUnit }>(
      '/api/property-suite/properties',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateProperty(token: string, id: string, payload: Partial<PropertyUnit>) {
    return requestJson<{ ok: boolean; property: PropertyUnit }>(
      `/api/property-suite/properties/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  createReceipt(token: string, payload: Partial<PropertyReceipt>) {
    return requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/receipts',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateReceipt(token: string, id: string, payload: Partial<PropertyReceipt>) {
    return requestJson<{ ok: boolean; receipt: PropertyReceipt; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  deleteReceipt(token: string, id: string) {
    return requestJson<{ ok: boolean; deletedId: string; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    );
  },

  dispatchReceipt(token: string, id: string, channel: DispatchChannel, recipient?: string) {
    return requestJson<{
      ok: boolean;
      receipt: PropertyReceipt;
      auditEvent?: AuditEventPayload;
    }>(
      `/api/property-suite/receipts/${encodeURIComponent(id)}/dispatch`,
      { method: 'POST', body: JSON.stringify({ channel, recipient }) },
      token
    );
  },

  updateTemplate(token: string, template: ReceiptTemplateConfig) {
    return requestJson<{ ok: boolean; template: ReceiptTemplateConfig; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/template',
      { method: 'PUT', body: JSON.stringify(template) },
      token
    );
  },

  fetchRbacUsers(token: string) {
    return requestJson<{ ok: boolean; users: RbacDirectoryUser[] }>(
      '/api/property-suite/rbac/users',
      { method: 'GET' },
      token
    );
  },

  createRbacUser(
    token: string,
    payload: {
      name: string;
      email: string;
      password: string;
      roles: string[];
      responsibilities: string[];
      privileges: PrivilegeKey[];
    }
  ) {
    return requestJson<{ ok: boolean; user: RbacDirectoryUser; auditEvent?: AuditEventPayload }>(
      '/api/property-suite/rbac/users',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    );
  },

  updateUserRbac(
    token: string,
    userId: string,
    payload: {
      roles: string[];
      responsibilities: string[];
      privileges: PrivilegeKey[];
    }
  ) {
    return requestJson<{ ok: boolean; user: RbacDirectoryUser; auditEvent?: AuditEventPayload }>(
      `/api/property-suite/rbac/users/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      token
    );
  },

  geminiAssist<T = Record<string, unknown>>(
    token: string,
    mode: 'parse_entry' | 'bilingual_notes' | 'portfolio_brief',
    prompt?: string
  ) {
    return requestJson<{
      ok: boolean;
      mode: string;
      extracted?: T;
      draft?: T;
      brief?: string;
    }>(
      '/api/gemini/receipt-assist',
      { method: 'POST', body: JSON.stringify({ mode, prompt }) },
      token
    );
  }
};
