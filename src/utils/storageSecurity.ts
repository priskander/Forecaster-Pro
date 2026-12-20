import type {
  DispatchChannel,
  LandlordProfile,
  LeaseContractRecord,
  LeaseContractTemplate,
  PrivilegeKey,
  PropertyReceipt,
  PropertyUnit,
  PropertyWorkspace,
  ReceiptTemplateConfig,
  TenantProfile,
  UserSession
} from '../types/propertyReceipt';
import { createDefaultContractTemplate } from './contractTemplate';
import { createDefaultReceiptTemplate } from './receiptNormalizer';
import {
  DEMO_REGISTERED_CONTRACTS_KEY,
  generateContractNumber,
  loadLocalContracts,
  mergeWorkspaceContracts,
  normalizeStoredLeaseContract,
  removeLocalContract,
  upsertLocalContract
} from './contractStore';
import {
  DEMO_REGISTERED_RECEIPTS_KEY,
  generateReceiptNumber,
  loadLocalReceipts,
  mergeWorkspaceReceipts,
  normalizeStoredPropertyReceipt,
  removeLocalReceipt,
  upsertLocalReceipt
} from './receiptStore';

export const DEMO_MEMORY_TOKEN = '__demo_memory__';

export const SAFE_UI_PREF_KEYS = new Set<string>([
  'pro_theme',
  'forecaster_lang',
  'forecaster_explicit_logout'
]);

export const SAFE_SESSION_KEYS = new Set<string>([
  'fp_sw_refresh_done_20261130'
]);

const KNOWN_INDEXED_DB_NAMES = [
  'forecaster_pro',
  'forecaster_db',
  'forecaster-pro',
  'firebaseLocalStorageDb',
  'keyval-store'
];

export function purgeAllClientUserData(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && !SAFE_UI_PREF_KEYS.has(k)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => {
        try {
          window.localStorage.removeItem(k);
        } catch {}
      });
    }
  } catch {}

  try {
    if (window.sessionStorage) {
      const sessKeysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && !SAFE_SESSION_KEYS.has(k)) {
          sessKeysToRemove.push(k);
        }
      }
      sessKeysToRemove.forEach(k => {
        try {
          window.sessionStorage.removeItem(k);
        } catch {}
      });
    }
  } catch {}

  try {
    const idb = window.indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> };
    if (idb && typeof idb.deleteDatabase === 'function') {
      const deleteDb = (name: string) => {
        if (!name) return;
        try {
          idb.deleteDatabase(name);
        } catch {}
      };
      KNOWN_INDEXED_DB_NAMES.forEach(deleteDb);
      if (typeof idb.databases === 'function') {
        idb
          .databases()
          .then(dbs => {
            if (Array.isArray(dbs)) {
              dbs.forEach(db => {
                if (db?.name) deleteDb(db.name);
              });
            }
          })
          .catch(() => {});
      }
    }
  } catch {}

  resetDemoMemoryWorkspace();
}

export function maskSensitiveId(value?: string | null): string {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(10, Math.max(4, clean.length - 4)))}${clean.slice(-4)}`;
}

const SENSITIVE_FIELD_NAMES = new Set([
  'nationalid',
  'tenantnationalid',
  'deednumber',
  'contractreference',
  'chassisnumber',
  'enginenumber',
  'compulsoryinsurancenumber',
  'vin'
]);

export function scrubSensitiveRecordFields<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map(item => scrubSensitiveRecordFields(item)) as unknown as T;
  }
  if (!input || typeof input !== 'object') {
    return input;
  }
  const src = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  Object.keys(src).forEach(key => {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (SENSITIVE_FIELD_NAMES.has(normalized)) {
      return;
    }
    const val = src[key];
    out[key] = typeof val === 'object' && val !== null ? scrubSensitiveRecordFields(val) : val;
  });
  return out as T;
}

const DEMO_PRIVILEGES: PrivilegeKey[] = [
  'receipt:create',
  'receipt:dispatch',
  'receipt:edit_data',
  'template:customize'
];

export function createSyntheticDemoSession(): UserSession {
  return {
    id: 'demo_local_session',
    name: 'Demo Explorer',
    email: 'demo@example.invalid',
    role: 'owner',
    supabaseRole: 'owner',
    platformRole: null,
    workspaceRole: 'owner',
    workspaceName: 'Synthetic Demo Portfolio',
    hasWorkspaceMembership: true,
    isAppAdmin: false,
    authProvider: 'local',
    subscription_tier: 'Demo Sandbox',
    tier: 'Demo Sandbox',
    organizationId: null,
    vaultId: 'demo-in-memory-only',
    isPrimary: false,
    isMainAdmin: false,
    isSuperAdmin: false,
    isAdmin: false,
    isDemo: true,
    roles: ['Demo Sandbox (Synthetic In-Memory Only)'],
    responsibilities: ['Interactive preview with synthetic sample records only'],
    privileges: [...DEMO_PRIVILEGES]
  };
}

export function createSyntheticDemoWorkspace(): PropertyWorkspace {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const landlord: LandlordProfile = {
    nameEN: 'Sample Property Holdings',
    nameAR: 'مجموعة العقارات النموذجية',
    nationalId: 'DEMO-OWNER-001',
    nationalityAR: 'نموذجي',
    religionAR: '',
    addressAR: '100 شارع النموذج، المنطقة الأولى',
    instapayPhone: '+000-000-0000',
    taxRegNo: 'DEMO-TAX-001',
    contactPhone: '+000-000-0000',
    contactEmail: 'owner@demo.invalid'
  };

  const tenants: TenantProfile[] = [
    {
      id: 'ten_demo_101',
      fullName: 'Sample Tenant A',
      nationalId: 'DEMO-ID-0001',
      idIssuePlace: 'Sample Registry',
      nationalityAR: 'نموذجي',
      religionAR: '',
      addressAR: '100 شارع النموذج، وحدة 101',
      phone: '+000-000-0001',
      email: 'tenant-a@demo.invalid',
      updatedAt: now
    },
    {
      id: 'ten_demo_102',
      fullName: 'Sample Consulting Co',
      nationalId: 'DEMO-ID-0002',
      idIssuePlace: 'Sample Registry',
      nationalityAR: 'نموذجي',
      religionAR: '',
      addressAR: '200 شارع النموذج، وحدة 202',
      phone: '+000-000-0002',
      email: 'tenant-b@demo.invalid',
      updatedAt: now
    }
  ];

  const properties: PropertyUnit[] = [
    {
      id: 'prop_demo_101',
      code: 'DEMO-U101',
      nameEN: 'Sample Residence — Unit 101',
      nameAR: 'وحدة سكنية نموذجية 101',
      addressEN: '100 Sample Street, District 1',
      addressAR: '100 شارع النموذج، المنطقة الأولى',
      unitNumber: '101',
      floorNumber: 'الأول',
      usagePurposeAR: 'كسكن نموذجي',
      unitType: 'Residential',
      monthlyRent: 24000,
      defaultSecurityDeposit: 24000,
      currency: 'EGP',
      status: 'Occupied',
      tenantId: 'ten_demo_101',
      tenantName: 'Sample Tenant A',
      tenantPhone: '+000-000-0001',
      tenantEmail: 'tenant-a@demo.invalid',
      tenantNationalId: 'DEMO-ID-0001',
      tenantIdIssuePlace: 'Sample Registry',
      tenantNationalityAR: 'نموذجي',
      tenantAddressAR: '100 شارع النموذج، المنطقة الأولى',
      inventoryItems: ['Sample Sofa Set', 'Sample Dining Table', 'Sample Refrigerator']
    },
    {
      id: 'prop_demo_102',
      code: 'DEMO-OFF2',
      nameEN: 'Sample Office Suite 202',
      nameAR: 'مكتب نموذجي 202',
      addressEN: '200 Sample Avenue, District 2',
      addressAR: '200 طريق النموذج، المنطقة الثانية',
      unitNumber: '202',
      floorNumber: 'الثاني',
      usagePurposeAR: 'كمقر إداري نموذجي',
      unitType: 'Office',
      monthlyRent: 38500,
      defaultSecurityDeposit: 38500,
      currency: 'EGP',
      status: 'Occupied',
      tenantId: 'ten_demo_102',
      tenantName: 'Sample Consulting Co',
      tenantPhone: '+000-000-0002',
      tenantEmail: 'tenant-b@demo.invalid',
      tenantNationalId: 'DEMO-ID-0002',
      tenantIdIssuePlace: 'Sample Registry',
      tenantNationalityAR: 'نموذجي',
      tenantAddressAR: '200 طريق النموذج، المنطقة الثانية',
      inventoryItems: []
    },
    {
      id: 'prop_demo_103',
      code: 'DEMO-V08',
      nameEN: 'Sample Villa Unit 303',
      nameAR: 'فيلا نموذجية 303',
      addressEN: '300 Sample Way, District 3',
      addressAR: '300 مسار النموذج، المنطقة الثالثة',
      unitNumber: '303',
      floorNumber: 'الأرضي والأول',
      usagePurposeAR: 'كسكن نموذجي',
      unitType: 'Villa',
      monthlyRent: 65000,
      defaultSecurityDeposit: 65000,
      currency: 'EGP',
      status: 'Vacant',
      tenantName: '',
      tenantPhone: '',
      tenantEmail: '',
      inventoryItems: []
    }
  ];

  const receipts: PropertyReceipt[] = [
    {
      id: 'rcp_demo_001',
      receiptNumber: 'PI-DEMO-0001',
      propertyId: 'prop_demo_101',
      propertyNameEN: 'Sample Residence — Unit 101',
      propertyNameAR: 'وحدة سكنية نموذجية 101',
      unitCode: 'DEMO-U101',
      tenantName: 'Sample Tenant A',
      tenantPhone: '+000-000-0001',
      tenantEmail: 'tenant-a@demo.invalid',
      paymentDate: today,
      billingPeriod: 'Sample Billing Period',
      category: 'Monthly Rent',
      paymentMethod: 'Instapay',
      baseRent: 24000,
      utilitiesAmount: 850,
      securityDepositAmount: 0,
      vatRate: 0,
      vatAmount: 0,
      totalAmount: 24850,
      currency: 'EGP',
      status: 'Paid',
      notesEN: 'Synthetic sample residential rent payment.',
      notesAR: 'دفعة إيجار نموذجية للاختبار فقط.',
      customFieldValues: {
        contractReference: 'LC-DEMO-001',
        bankReference: 'DEMO-REF-001'
      },
      dispatchHistory: [],
      createdAt: now,
      createdBy: 'Demo Sandbox',
      updatedAt: now
    },
    {
      id: 'rcp_demo_002',
      receiptNumber: 'PI-DEMO-0002',
      propertyId: 'prop_demo_102',
      propertyNameEN: 'Sample Office Suite 202',
      propertyNameAR: 'مكتب نموذجي 202',
      unitCode: 'DEMO-OFF2',
      tenantName: 'Sample Consulting Co',
      tenantPhone: '+000-000-0002',
      tenantEmail: 'tenant-b@demo.invalid',
      paymentDate: today,
      billingPeriod: 'Sample Billing Period',
      category: 'Monthly Rent',
      paymentMethod: 'Bank Transfer',
      baseRent: 38500,
      utilitiesAmount: 1500,
      securityDepositAmount: 0,
      vatRate: 14,
      vatAmount: 5600,
      totalAmount: 45600,
      currency: 'EGP',
      status: 'Paid',
      notesEN: 'Synthetic sample commercial office lease receipt.',
      notesAR: 'إيصال إيجار إداري نموذجي للاختبار فقط.',
      customFieldValues: {
        contractReference: 'LC-DEMO-002',
        bankReference: 'DEMO-REF-002'
      },
      dispatchHistory: [],
      createdAt: now,
      createdBy: 'Demo Sandbox',
      updatedAt: now
    }
  ];

  const contractTemplate = createDefaultContractTemplate();
  const contracts: LeaseContractRecord[] = [
    {
      id: 'ct_demo_001',
      contractNumber: 'LC-DEMO-001',
      propertyId: 'prop_demo_101',
      tenantId: 'ten_demo_101',
      status: 'Active',
      contractDay: 'الاثنين',
      contractDate: today,
      contractTime: '12:00',
      notaryOffice: contractTemplate.defaultNotaryOffice,
      notaryOfficial: contractTemplate.defaultNotaryOfficial,
      headerTitleAR: contractTemplate.headerTitleAR,
      headerSubtitleAR: contractTemplate.headerSubtitleAR,
      legalNoticeAR: contractTemplate.legalNoticeAR,
      lawReferenceAR: contractTemplate.lawReferenceAR,
      preambleAR: contractTemplate.preambleAR,
      landlordSnapshot: {
        nameAR: landlord.nameAR,
        nationalityAR: 'نموذجي',
        religionAR: '',
        addressAR: landlord.addressAR || '',
        nationalId: 'DEMO-OWNER-001',
        phone: landlord.contactPhone,
        instapayPhone: landlord.instapayPhone || ''
      },
      tenantSnapshot: {
        nameAR: 'Sample Tenant A',
        nationalityAR: 'نموذجي',
        religionAR: '',
        addressAR: '100 شارع النموذج، المنطقة الأولى',
        nationalId: 'DEMO-ID-0001',
        idIssuePlace: 'Sample Registry',
        phone: '+000-000-0001',
        email: 'tenant-a@demo.invalid'
      },
      unitSnapshot: {
        unitCode: 'DEMO-U101',
        unitNumber: '101',
        floorNumber: 'الأول',
        addressAR: '100 شارع النموذج، المنطقة الأولى',
        usagePurposeAR: 'كسكن نموذجي',
        monthlyRent: 24000,
        monthlyRentWords: 'أربعة وعشرون ألفاً فقط لا غير',
        securityDeposit: 24000,
        securityDepositWords: 'أربعة وعشرون ألفاً فقط لا غير',
        currency: 'EGP'
      },
      startDate: today,
      endDate: `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`,
      leaseDuration: 'سنة واحدة نموذجية',
      terminationNoticePeriod: contractTemplate.terminationNoticePeriod,
      lateGracePeriod: contractTemplate.lateGracePeriod,
      inventoryItems: ['Sample Sofa Set', 'Sample Dining Table', 'Sample Refrigerator'],
      clauses: contractTemplate.clauses.map(c => ({ ...c })),
      createdAt: now,
      createdBy: 'Demo Sandbox',
      updatedAt: now
    }
  ];

  const template: ReceiptTemplateConfig = createDefaultReceiptTemplate({
    landlordNameEN: landlord.nameEN,
    landlordNameAR: landlord.nameAR,
    portfolioTitleEN: 'Synthetic Demo Portfolio',
    portfolioTitleAR: 'محفظة العقارات النموذجية',
    headerTitleEN: 'Rent & Payment Receipt',
    headerTitleAR: 'إيصال سداد إيجار',
    taxIdLabel: 'Tax ID',
    showVatModule: true,
    defaultVatPercent: 14,
    showSecurityDepositModule: true,
    showUtilitiesModule: true,
    footerNoteEN: 'Synthetic sample preview receipt — not a real financial or legal record.',
    footerNoteAR: 'إيصال معاينة نموذجي — بيانات غير حقيقية للاختبار فقط.',
    updatedAt: now
  });

  return {
    vaultId: 'demo-in-memory-only',
    landlord,
    tenants,
    properties,
    receipts,
    template,
    contractTemplate,
    contracts,
    updatedAt: now
  };
}

let _demoWorkspaceState: PropertyWorkspace | null = null;

export function getDemoMemoryWorkspace(): PropertyWorkspace {
  if (!_demoWorkspaceState) {
    _demoWorkspaceState = createSyntheticDemoWorkspace();
  }
  return _demoWorkspaceState;
}

export function resetDemoMemoryWorkspace(): void {
  _demoWorkspaceState = null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(DEMO_REGISTERED_CONTRACTS_KEY);
      window.sessionStorage.removeItem(DEMO_REGISTERED_RECEIPTS_KEY);
    } catch {}
  }
}

export function handleDemoPropertyApiRequest<T>(url: string, options: RequestInit = {}): T {
  const ws = getDemoMemoryWorkspace();
  const method = String(options.method || 'GET').toUpperCase();
  const body =
    typeof options.body === 'string' && options.body
      ? (JSON.parse(options.body) as Record<string, any>)
      : {};
  const now = new Date().toISOString();

  if (url === '/api/auth/me') {
    return { ok: true, user: createSyntheticDemoSession() } as unknown as T;
  }
  if (url === '/api/auth/logout') {
    resetDemoMemoryWorkspace();
    return { ok: true } as unknown as T;
  }
  if (url === '/api/property-suite/workspace' && method === 'GET') {
    const demoUser = createSyntheticDemoSession();
    ws.contracts = mergeWorkspaceContracts(ws.contracts, 'demo_local_session', 'demo@example.invalid', true);
    ws.receipts = mergeWorkspaceReceipts(ws.receipts, 'demo_local_session', 'demo@example.invalid', true);
    return {
      ok: true,
      workspace: ws,
      rbac: {
        roles: demoUser.roles,
        responsibilities: demoUser.responsibilities,
        privileges: demoUser.privileges
      }
    } as unknown as T;
  }
  if (url === '/api/property-suite/landlord' && method === 'PUT') {
    ws.landlord = { ...ws.landlord, ...(body as Partial<LandlordProfile>) };
    ws.updatedAt = now;
    return { ok: true, landlord: ws.landlord } as unknown as T;
  }
  if (url === '/api/property-suite/tenants' && method === 'POST') {
    const tenant: TenantProfile = {
      id: `ten_demo_${Date.now()}`,
      fullName: String(body.fullName || 'Sample Tenant'),
      nationalId: String(body.nationalId || 'DEMO-ID'),
      idIssuePlace: String(body.idIssuePlace || ''),
      nationalityAR: String(body.nationalityAR || ''),
      religionAR: String(body.religionAR || ''),
      addressAR: String(body.addressAR || ''),
      phone: String(body.phone || ''),
      email: String(body.email || ''),
      updatedAt: now
    };
    ws.tenants = [tenant, ...(ws.tenants || [])];
    ws.updatedAt = now;
    return { ok: true, tenant } as unknown as T;
  }
  if (url.startsWith('/api/property-suite/tenants/') && method === 'PUT') {
    const id = decodeURIComponent(url.split('/').pop() || '');
    const idx = (ws.tenants || []).findIndex(t => t.id === id);
    if (idx >= 0 && ws.tenants) {
      ws.tenants[idx] = { ...ws.tenants[idx], ...body, updatedAt: now };
      return { ok: true, tenant: ws.tenants[idx] } as unknown as T;
    }
  }
  if (url.startsWith('/api/property-suite/tenants/') && method === 'DELETE') {
    const id = decodeURIComponent(url.split('/').pop() || '');
    ws.tenants = (ws.tenants || []).filter(t => t.id !== id);
    return { ok: true, deletedId: id } as unknown as T;
  }
  if (url === '/api/property-suite/properties' && method === 'POST') {
    const property: PropertyUnit = {
      id: `prop_demo_${Date.now()}`,
      code: String(body.code || 'DEMO-NEW'),
      nameEN: String(body.nameEN || 'Sample Unit'),
      nameAR: String(body.nameAR || 'وحدة نموذجية'),
      addressEN: String(body.addressEN || ''),
      addressAR: String(body.addressAR || ''),
      unitType: body.unitType || 'Residential',
      monthlyRent: Number(body.monthlyRent || 0),
      currency: body.currency || 'EGP',
      status: body.status || 'Vacant',
      tenantName: String(body.tenantName || ''),
      tenantPhone: String(body.tenantPhone || ''),
      tenantEmail: String(body.tenantEmail || ''),
      ...body
    };
    ws.properties = [property, ...ws.properties];
    ws.updatedAt = now;
    return { ok: true, property } as unknown as T;
  }
  if (url.startsWith('/api/property-suite/properties/') && method === 'PUT') {
    const id = decodeURIComponent(url.split('/').pop() || '');
    const idx = ws.properties.findIndex(p => p.id === id);
    if (idx >= 0) {
      ws.properties[idx] = { ...ws.properties[idx], ...body };
      return { ok: true, property: ws.properties[idx] } as unknown as T;
    }
  }
  if (url === '/api/property-suite/receipts' && method === 'POST') {
    const demoScopeId = 'demo_local_session';
    const demoEmail = 'demo@example.invalid';
    const existingReceipts = mergeWorkspaceReceipts(ws.receipts, demoScopeId, demoEmail, true);
    const matchedProp = body.propertyId ? ws.properties.find(p => p.id === body.propertyId) : undefined;
    const baseRent = Number(body.baseRent || 0);
    const utilitiesAmount = Number(body.utilitiesAmount || 0);
    const securityDepositAmount = Number(body.securityDepositAmount || 0);
    const vatRate = Number(body.vatRate || 0);
    const vatAmount =
      body.vatAmount !== undefined && body.vatAmount !== null
        ? Number(body.vatAmount)
        : Math.round((baseRent + utilitiesAmount) * (vatRate / 100) * 100) / 100;
    const totalAmount =
      body.totalAmount !== undefined && body.totalAmount !== null
        ? Number(body.totalAmount)
        : Math.round((baseRent + utilitiesAmount + securityDepositAmount + vatAmount) * 100) / 100;
    const rawId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `rcp_demo_${Date.now()}`;
    const receipt = normalizeStoredPropertyReceipt({
      ...body,
      id: rawId,
      receiptNumber: String(body.receiptNumber || generateReceiptNumber(existingReceipts.length, 'PI-DEMO')),
      propertyId: String(matchedProp?.id || body.propertyId || ''),
      propertyNameEN: String(body.propertyNameEN || matchedProp?.nameEN || 'Sample Unit'),
      propertyNameAR: String(body.propertyNameAR || matchedProp?.nameAR || ''),
      unitCode: String(body.unitCode || matchedProp?.code || 'DEMO'),
      tenantName: String(body.tenantName || ''),
      tenantPhone: String(body.tenantPhone || ''),
      tenantEmail: String(body.tenantEmail || ''),
      ...(Array.isArray(body.tenantIds) ? { tenantIds: body.tenantIds } : {}),
      ...(Array.isArray(body.coTenants) ? { coTenants: body.coTenants } : {}),
      paymentDate: String(body.paymentDate || now.slice(0, 10)),
      billingPeriod: String(body.billingPeriod || 'Sample Period'),
      ...(body.coverageStart ? { coverageStart: String(body.coverageStart) } : {}),
      ...(body.coverageEnd ? { coverageEnd: String(body.coverageEnd) } : {}),
      ...(body.coverageMode === 'advance' || body.coverageMode === 'arrears' ? { coverageMode: body.coverageMode } : {}),
      ...(body.rentalTerm ? { rentalTerm: String(body.rentalTerm) } : {}),
      category: body.category || 'Monthly Rent',
      paymentMethod: body.paymentMethod || 'Instapay',
      baseRent,
      utilitiesAmount,
      securityDepositAmount,
      vatRate,
      vatAmount,
      totalAmount,
      currency: body.currency || matchedProp?.currency || 'EGP',
      status: body.status || 'Paid',
      notesEN: String(body.notesEN || ''),
      notesAR: String(body.notesAR || ''),
      customFieldValues: body.customFieldValues || {},
      dispatchHistory: Array.isArray(body.dispatchHistory) ? body.dispatchHistory : [],
      createdAt: body.createdAt || now,
      createdBy: body.createdBy || 'Demo Sandbox',
      syncPending: false,
      updatedAt: now
    });
    const saved = upsertLocalReceipt(receipt, demoScopeId, demoEmail, true);
    ws.receipts = [saved, ...ws.receipts.filter(r => r.id !== saved.id)];
    ws.updatedAt = now;
    return { ok: true, receipt: saved } as unknown as T;
  }
  if (url.startsWith('/api/property-suite/receipts/') && url.endsWith('/dispatch') && method === 'POST') {
    const demoScopeId = 'demo_local_session';
    const demoEmail = 'demo@example.invalid';
    const parts = url.split('/');
    const id = decodeURIComponent(parts[parts.length - 2] || '');
    const r =
      ws.receipts.find(x => x.id === id) ||
      loadLocalReceipts(demoScopeId, demoEmail, true).find(x => x.id === id);
    if (r) {
      const updated = normalizeStoredPropertyReceipt({
        ...r,
        dispatchHistory: [
          {
            id: `dsp_demo_${Date.now()}`,
            channel: (body.channel || 'Print') as DispatchChannel,
            recipient: String(body.recipient || r.tenantEmail || ''),
            dispatchedAt: now,
            dispatchedBy: 'Demo Sandbox',
            deliveryStatus: 'Simulated (In-Memory Demo)'
          },
          ...(r.dispatchHistory || [])
        ],
        syncPending: false,
        updatedAt: now
      });
      upsertLocalReceipt(updated, demoScopeId, demoEmail, true);
      ws.receipts = [updated, ...ws.receipts.filter(x => x.id !== id)];
      ws.updatedAt = now;
      return { ok: true, receipt: updated } as unknown as T;
    }
  }
  if (url.startsWith('/api/property-suite/receipts/') && method === 'PUT') {
    const demoScopeId = 'demo_local_session';
    const demoEmail = 'demo@example.invalid';
    const id = decodeURIComponent(url.split('/').pop() || '');
    const idx = ws.receipts.findIndex(r => r.id === id);
    const localMatch = idx < 0 ? loadLocalReceipts(demoScopeId, demoEmail, true).find(r => r.id === id) : undefined;
    const baseReceipt = idx >= 0 ? ws.receipts[idx] : localMatch;
    if (baseReceipt) {
      const matchedProp = body.propertyId ? ws.properties.find(p => p.id === body.propertyId) : undefined;
      const updated = normalizeStoredPropertyReceipt({
        ...baseReceipt,
        ...body,
        id,
        ...(matchedProp
          ? {
              propertyId: matchedProp.id,
              propertyNameEN: body.propertyNameEN || matchedProp.nameEN,
              propertyNameAR: body.propertyNameAR || matchedProp.nameAR,
              unitCode: body.unitCode || matchedProp.code
            }
          : {}),
        syncPending: false,
        updatedAt: now
      });
      upsertLocalReceipt(updated, demoScopeId, demoEmail, true);
      if (idx >= 0) {
        ws.receipts[idx] = updated;
      } else {
        ws.receipts = [updated, ...ws.receipts];
      }
      ws.updatedAt = now;
      return { ok: true, receipt: updated } as unknown as T;
    }
  }
  if (url.startsWith('/api/property-suite/receipts/') && method === 'DELETE') {
    const id = decodeURIComponent(url.split('/').pop() || '');
    ws.receipts = ws.receipts.filter(r => r.id !== id);
    removeLocalReceipt(id, 'demo_local_session', 'demo@example.invalid', true);
    ws.updatedAt = now;
    return { ok: true, deletedId: id } as unknown as T;
  }
  if (url === '/api/property-suite/template' && method === 'PUT') {
    ws.template = { ...ws.template, ...body, updatedAt: now } as ReceiptTemplateConfig;
    return { ok: true, template: ws.template } as unknown as T;
  }
  if (url === '/api/property-suite/contract-template' && method === 'PUT') {
    ws.contractTemplate = { ...(ws.contractTemplate || createDefaultContractTemplate()), ...body, updatedAt: now } as LeaseContractTemplate;
    return { ok: true, contractTemplate: ws.contractTemplate } as unknown as T;
  }
  if (url === '/api/property-suite/contracts' && method === 'POST') {
    const demoScopeId = 'demo_local_session';
    const demoEmail = 'demo@example.invalid';
    const existingContracts = mergeWorkspaceContracts(ws.contracts, demoScopeId, demoEmail, true);
    const tenantIds = Array.isArray(body.tenantIds)
      ? body.tenantIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : body.tenantId
      ? [String(body.tenantId).trim()]
      : [];
    const contractNumber = String(body.contractNumber || '').trim() || generateContractNumber(existingContracts.length);
    const rawContract = {
      id: body.id ? String(body.id) : `ct_demo_${Date.now()}`,
      ...body,
      contractNumber,
      tenantIds,
      tenantId: tenantIds[0] || String(body.tenantId || ''),
      createdAt: now,
      createdBy: 'Demo Sandbox',
      syncPending: false,
      updatedAt: now
    } as LeaseContractRecord;
    const saved = upsertLocalContract(rawContract, demoScopeId, demoEmail, true);
    ws.contracts = [saved, ...(ws.contracts || []).filter(c => c.id !== saved.id)];
    ws.updatedAt = now;
    return { ok: true, contract: saved } as unknown as T;
  }
  if (url.startsWith('/api/property-suite/contracts/') && method === 'PUT') {
    const demoScopeId = 'demo_local_session';
    const demoEmail = 'demo@example.invalid';
    const id = decodeURIComponent(url.split('/').pop() || '');
    const existingList = ws.contracts || [];
    const idx = existingList.findIndex(c => c.id === id);
    const localMatch = idx < 0 ? loadLocalContracts(demoScopeId, demoEmail, true).find(c => c.id === id) : undefined;
    const baseContract = idx >= 0 ? existingList[idx] : localMatch;
    if (baseContract) {
      const tenantIds = Array.isArray(body.tenantIds)
        ? body.tenantIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : body.tenantId !== undefined
        ? (body.tenantId ? [String(body.tenantId).trim()] : [])
        : baseContract.tenantIds;
      const updated = normalizeStoredLeaseContract({
        ...baseContract,
        ...body,
        id,
        contractNumber: String(body.contractNumber || baseContract.contractNumber || generateContractNumber(existingList.length)).trim(),
        ...(tenantIds ? { tenantIds, tenantId: tenantIds[0] || '' } : {}),
        syncPending: false,
        updatedAt: now
      });
      upsertLocalContract(updated, demoScopeId, demoEmail, true);
      if (idx >= 0 && ws.contracts) {
        ws.contracts[idx] = updated;
      } else {
        ws.contracts = [updated, ...existingList];
      }
      ws.updatedAt = now;
      return { ok: true, contract: updated } as unknown as T;
    }
  }
  if (url.startsWith('/api/property-suite/contracts/') && method === 'DELETE') {
    const id = decodeURIComponent(url.split('/').pop() || '');
    ws.contracts = (ws.contracts || []).filter(c => c.id !== id);
    removeLocalContract(id, 'demo_local_session', 'demo@example.invalid', true);
    ws.updatedAt = now;
    return { ok: true, deletedId: id } as unknown as T;
  }

  return { ok: true } as unknown as T;
}
