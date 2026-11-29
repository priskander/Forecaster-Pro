import express from 'express';
import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';

export type PropertyPrivilege =
  | 'receipt:create'
  | 'receipt:dispatch'
  | 'receipt:edit_data'
  | 'template:customize'
  | 'admin:manage_roles'
  | 'audit:view';

export const ALL_PRIVILEGES: PropertyPrivilege[] = [
  'receipt:create',
  'receipt:dispatch',
  'receipt:edit_data',
  'template:customize',
  'admin:manage_roles',
  'audit:view'
];

export type AuditAction =
  | 'RECEIPT_CREATED'
  | 'RECEIPT_DISPATCHED'
  | 'RECEIPT_EDITED'
  | 'RECEIPT_DELETED'
  | 'TEMPLATE_UPDATED'
  | 'ROLE_MODIFIED';

export interface StandardizedAuditEvent {
  eventId: string;
  timestamp: string;
  actor: {
    userId: string;
    userName: string;
    roles: string[];
  };
  action: AuditAction;
  targetId: string;
  changes: {
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  };
}

export interface PropertyUnitRecord {
  id: string;
  code: string;
  nameEN: string;
  nameAR: string;
  addressEN: string;
  addressAR: string;
  unitType: 'Residential' | 'Commercial' | 'Villa' | 'Office';
  monthlyRent: number;
  currency: 'EGP' | 'USD' | 'SAR' | 'EUR';
  status: 'Occupied' | 'Vacant' | 'Maintenance';
  tenantName: string;
  tenantPhone: string;
  tenantEmail: string;
}

export interface ReceiptCustomFieldConfig {
  id: string;
  key: string;
  labelEN: string;
  labelAR: string;
  type: 'text' | 'number' | 'date';
  required: boolean;
  enabled: boolean;
}

export interface ReceiptBilingualLabel {
  en: string;
  ar: string;
}

export interface ReceiptTemplateConfig {
  landlordNameEN: string;
  landlordNameAR: string;
  portfolioTitleEN: string;
  portfolioTitleAR: string;
  headerTitleEN: string;
  headerTitleAR: string;
  taxIdLabel: string;
  showVatModule: boolean;
  defaultVatPercent: number;
  showSecurityDepositModule: boolean;
  showUtilitiesModule: boolean;
  footerNoteEN: string;
  footerNoteAR: string;
  labels: Record<string, ReceiptBilingualLabel>;
  customFields: ReceiptCustomFieldConfig[];
  updatedAt: string;
}

export interface ReceiptDispatchLog {
  id: string;
  channel: 'Print' | 'PDF' | 'WhatsApp' | 'Email';
  recipient: string;
  dispatchedAt: string;
  dispatchedBy: string;
  deliveryStatus: string;
}

export interface PropertyReceiptRecord {
  id: string;
  receiptNumber: string;
  propertyId: string;
  propertyNameEN: string;
  propertyNameAR: string;
  unitCode: string;
  tenantName: string;
  tenantPhone: string;
  tenantEmail: string;
  paymentDate: string;
  billingPeriod: string;
  category: 'Monthly Rent' | 'Security Deposit' | 'Utilities Settlement' | 'Maintenance Fee' | 'Contract Renewal';
  paymentMethod: 'Bank Transfer' | 'Instapay' | 'Cash' | 'Cheque' | 'Card';
  baseRent: number;
  utilitiesAmount: number;
  securityDepositAmount: number;
  vatRate: number;
  vatAmount: number;
  totalAmount: number;
  currency: 'EGP' | 'USD' | 'SAR' | 'EUR';
  status: 'Paid' | 'Pending' | 'Overdue' | 'Refunded';
  notesEN: string;
  notesAR: string;
  customFieldValues: Record<string, string>;
  dispatchHistory: ReceiptDispatchLog[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface PropertyWorkspaceData {
  vaultId: string;
  landlord: {
    nameEN: string;
    nameAR: string;
    taxRegNo: string;
    contactPhone: string;
    contactEmail: string;
  };
  properties: PropertyUnitRecord[];
  receipts: PropertyReceiptRecord[];
  template: ReceiptTemplateConfig;
  updatedAt: string;
}

export interface PropertySuiteDeps {
  db: any;
  saveDatabase: (database: any) => boolean;
  getAuthenticatedUser: (req: express.Request, res: express.Response) => any | null;
  logAdminAction: (
    adminEmail: string,
    action: string,
    category: 'platform_release' | 'feature_flag' | 'maintenance' | 'user_management' | 'security',
    details: string,
    metadata?: any
  ) => any;
  hashPassword: (password: string, salt: string) => string;
  validateStrongPassword: (password: string) => { valid: boolean; message?: string };
  dispatchOutboundEmail?: (opts: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }) => Promise<{ sent: boolean; provider: string; status: 'delivered' | 'pending_transport' | 'failed'; error?: string }>;
  isEmailTransportConfigured?: () => boolean;
}

const VALID_AUDIT_ACTIONS: AuditAction[] = [
  'RECEIPT_CREATED',
  'RECEIPT_DISPATCHED',
  'RECEIPT_EDITED',
  'RECEIPT_DELETED',
  'TEMPLATE_UPDATED',
  'ROLE_MODIFIED'
];

export function resolveUserRbac(user: any): {
  roles: string[];
  responsibilities: string[];
  privileges: PropertyPrivilege[];
} {
  if (!user) {
    return { roles: [], responsibilities: [], privileges: [] };
  }

  const isDemo = !!user.isDemo;
  const isMainAdmin = !isDemo && (!!user.isMainAdmin || user.role === 'main_admin');
  const isOwner = !isDemo && (user.role === 'owner' || !!user.isPrimary);

  let defaultRoles: string[] = ['Team Member'];
  let defaultResponsibilities: string[] = [
    'Record rental & financial transactions and issue official receipts',
    'Dispatch receipts via Print, PDF, WhatsApp, or Email'
  ];
  let defaultPrivileges: PropertyPrivilege[] = ['receipt:create', 'receipt:dispatch'];

  if (isMainAdmin) {
    defaultRoles = ['Master Admin', 'Landlord Owner'];
    defaultResponsibilities = [
      'Full platform governance & landlord administration',
      'Assign dynamic roles, responsibilities, and privileges',
      'Inspect complete compliance audit logs',
      'Create, edit, delete, and dispatch rental receipts',
      'Customize bilingual EN/AR receipt templates and modules'
    ];
    defaultPrivileges = [...ALL_PRIVILEGES];
  } else if (isOwner) {
    defaultRoles = ['Landlord Owner'];
    defaultResponsibilities = [
      'Manage Peter Iskander property portfolio and team access',
      'Assign roles, responsibilities, and privileges',
      'Review workspace audit log history',
      'Create, edit, delete, and dispatch rental receipts',
      'Customize bilingual EN/AR receipt templates'
    ];
    defaultPrivileges = [...ALL_PRIVILEGES];
  } else if (user.role === 'manager') {
    defaultRoles = ['Property Manager'];
    defaultResponsibilities = [
      'Issue, edit, and dispatch tenant receipts',
      'Maintain bilingual EN/AR receipt template settings',
      'Review audit log activity'
    ];
    defaultPrivileges = [
      'receipt:create',
      'receipt:dispatch',
      'receipt:edit_data',
      'template:customize',
      'audit:view'
    ];
  } else if (user.role === 'viewer') {
    defaultRoles = ['Auditor / Viewer'];
    defaultResponsibilities = ['Read-only inspection of portfolio properties and receipts'];
    defaultPrivileges = [];
  }

  const roles =
    Array.isArray(user.roles) && user.roles.length > 0
      ? user.roles.filter((r: unknown) => typeof r === 'string' && r.trim()).map((r: string) => r.trim())
      : defaultRoles;

  const responsibilities =
    Array.isArray(user.responsibilities) && user.responsibilities.length > 0
      ? user.responsibilities.filter((r: unknown) => typeof r === 'string' && r.trim()).map((r: string) => r.trim())
      : defaultResponsibilities;

  let privileges: PropertyPrivilege[];
  if (Array.isArray(user.privileges)) {
    const filtered = user.privileges.filter((p: unknown): p is PropertyPrivilege =>
      ALL_PRIVILEGES.includes(p as PropertyPrivilege)
    );
    privileges = Array.from(new Set(filtered));
  } else {
    privileges = defaultPrivileges;
  }

  // Safeguards: demo users never receive admin:manage_roles; active master admins always keep admin/audit controls
  if (isDemo) {
    privileges = privileges.filter(p => p !== 'admin:manage_roles');
  } else if (isMainAdmin) {
    if (!privileges.includes('admin:manage_roles')) privileges.push('admin:manage_roles');
    if (!privileges.includes('audit:view')) privileges.push('audit:view');
  }

  return { roles, responsibilities, privileges };
}

function createDefaultTemplate(): ReceiptTemplateConfig {
  return {
    landlordNameEN: 'Peter Iskander',
    landlordNameAR: 'بيتر إسكندر',
    portfolioTitleEN: 'Peter Iskander Real Estate Portfolio',
    portfolioTitleAR: 'محفظة عقارات بيتر إسكندر',
    headerTitleEN: 'Official Rental & Financial Receipt',
    headerTitleAR: 'إيصال استلام إيجار ومستحقات مالية',
    taxIdLabel: 'TRN-408-912-350',
    showVatModule: true,
    defaultVatPercent: 14,
    showSecurityDepositModule: true,
    showUtilitiesModule: true,
    footerNoteEN: 'Thank you for your timely payment. Please retain this official receipt for your financial and lease records.',
    footerNoteAR: 'شكراً لالتزامكم بالسداد في الموعد المحدد. يرجى الاحتفاظ بهذا الإيصال الرسمي لسجلاتكم المالية والإيجارية.',
    labels: {
      receiptNo: { en: 'Receipt No.', ar: 'رقم الإيصال' },
      date: { en: 'Payment Date', ar: 'تاريخ السداد' },
      tenant: { en: 'Received From (Tenant)', ar: 'استلمنا من السيد / المستأجر' },
      property: { en: 'Property & Unit', ar: 'العقار والوحدة' },
      period: { en: 'Billing Period', ar: 'عن فترة' },
      paymentMethod: { en: 'Payment Method', ar: 'طريقة الدفع' },
      baseRent: { en: 'Base Rental Amount', ar: 'قيمة الإيجار الأساسي' },
      utilities: { en: 'Utilities & Services', ar: 'المرافق والخدمات' },
      securityDeposit: { en: 'Security Deposit', ar: 'مبلغ التأمين' },
      vat: { en: 'Value Added Tax (VAT)', ar: 'ضريبة القيمة المضافة' },
      total: { en: 'Total Amount Received', ar: 'إجمالي المبلغ المستلم' },
      signature: { en: 'Authorized Landlord Signature', ar: 'توقيع المالك / المفوض' }
    },
    customFields: [
      {
        id: 'cf_contract_ref',
        key: 'contractReference',
        labelEN: 'Lease Contract Ref.',
        labelAR: 'مرجع عقد الإيجار',
        type: 'text',
        required: false,
        enabled: true
      },
      {
        id: 'cf_bank_ref',
        key: 'bankReference',
        labelEN: 'Bank / Instapay Ref.',
        labelAR: 'رقم المرجع البنكي / إنستاباي',
        type: 'text',
        required: false,
        enabled: true
      }
    ],
    updatedAt: new Date().toISOString()
  };
}

const DEMO_VAULT_ID = 'demo-showcase-vault';
const DEMO_SAMPLE_PROPERTY_IDS = new Set(['prop_pi_101', 'prop_pi_102', 'prop_pi_103']);
const DEMO_SAMPLE_RECEIPT_IDS = new Set(['rcp_pi_001', 'rcp_pi_002']);

function createDefaultWorkspace(vaultId: string, includeDemoSeed: boolean = false): PropertyWorkspaceData {
  const now = new Date().toISOString();
  const sampleProperties: PropertyUnitRecord[] = [
    {
      id: 'prop_pi_101',
      code: 'NV-4B',
      nameEN: 'Nile View Residence — Apt 4B',
      nameAR: 'برج إطلالة النيل — شقة 4B',
      addressEN: '14 Corniche El Nil, Maadi, Cairo',
      addressAR: '14 كورنيش النيل، المعادي، القاهرة',
      unitType: 'Residential',
      monthlyRent: 24000,
      currency: 'EGP',
      status: 'Occupied',
      tenantName: 'Tarek El-Masry',
      tenantPhone: '+201001234567',
      tenantEmail: 'tarek.elmasry@example.com'
    },
    {
      id: 'prop_pi_102',
      code: 'ZM-OFF2',
      nameEN: 'Zamalek Executive Suite 204',
      nameAR: 'مكتب الزمالك التنفيذي 204',
      addressEN: '26th of July Corridor, Zamalek, Cairo',
      addressAR: 'محور 26 يوليو، الزمالك، القاهرة',
      unitType: 'Office',
      monthlyRent: 38500,
      currency: 'EGP',
      status: 'Occupied',
      tenantName: 'Nourhan Consulting LLC',
      tenantPhone: '+201229876543',
      tenantEmail: 'accounts@nourhan-consulting.example.com'
    },
    {
      id: 'prop_pi_103',
      code: 'NC-V08',
      nameEN: 'New Cairo Palm Villa 08',
      nameAR: 'فيلا النخيل 08 — القاهرة الجديدة',
      addressEN: 'Fifth Settlement, Sector 3, New Cairo',
      addressAR: 'التجمع الخامس، الحي الثالث، القاهرة الجديدة',
      unitType: 'Villa',
      monthlyRent: 65000,
      currency: 'EGP',
      status: 'Vacant',
      tenantName: '',
      tenantPhone: '',
      tenantEmail: ''
    }
  ];

  const today = now.slice(0, 10);
  const sampleReceipts: PropertyReceiptRecord[] = [
    {
      id: 'rcp_pi_001',
      receiptNumber: 'PI-2026-0001',
      propertyId: 'prop_pi_101',
      propertyNameEN: 'Nile View Residence — Apt 4B',
      propertyNameAR: 'برج إطلالة النيل — شقة 4B',
      unitCode: 'NV-4B',
      tenantName: 'Tarek El-Masry',
      tenantPhone: '+201001234567',
      tenantEmail: 'tarek.elmasry@example.com',
      paymentDate: today,
      billingPeriod: 'November 2026',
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
      notesEN: 'Monthly residential rent plus building concierge & water share.',
      notesAR: 'إيجار شهري للوحدة السكنية شاملاً حصة المياه والخدمات.',
      customFieldValues: {
        contractReference: 'LC-2026-NV4B',
        bankReference: 'IPN-904821'
      },
      dispatchHistory: [],
      createdAt: now,
      createdBy: 'System Initializer',
      updatedAt: now
    },
    {
      id: 'rcp_pi_002',
      receiptNumber: 'PI-2026-0002',
      propertyId: 'prop_pi_102',
      propertyNameEN: 'Zamalek Executive Suite 204',
      propertyNameAR: 'مكتب الزمالك التنفيذي 204',
      unitCode: 'ZM-OFF2',
      tenantName: 'Nourhan Consulting LLC',
      tenantPhone: '+201229876543',
      tenantEmail: 'accounts@nourhan-consulting.example.com',
      paymentDate: today,
      billingPeriod: 'November 2026',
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
      notesEN: 'Commercial office lease including 14% statutory VAT.',
      notesAR: 'إيجار مقر إداري شاملاً ضريبة القيمة المضافة 14٪.',
      customFieldValues: {
        contractReference: 'LC-2026-ZM204',
        bankReference: 'CIB-WIRE-7712'
      },
      dispatchHistory: [],
      createdAt: now,
      createdBy: 'System Initializer',
      updatedAt: now
    }
  ];

  return {
    vaultId,
    landlord: {
      nameEN: 'Peter Iskander',
      nameAR: 'بيتر إسكندر',
      taxRegNo: 'TRN-408-912-350',
      contactPhone: '+201000000000',
      contactEmail: 'office@peteriskander-estates.example.com'
    },
    properties: includeDemoSeed ? sampleProperties : [],
    receipts: includeDemoSeed ? sampleReceipts : [],
    template: createDefaultTemplate(),
    updatedAt: now
  };
}

function syncVaultRentalsIntoWorkspace(db: any, cleanVaultId: string, workspace: PropertyWorkspaceData): boolean {
  const vault = db.vaults?.[cleanVaultId];
  if (!vault) return false;
  let changed = false;

  const contracts: any[] = Array.isArray(vault.rentalContracts) ? vault.rentalContracts : [];
  const rentalProps: any[] = Array.isArray(vault.rentalProperties) ? vault.rentalProperties : [];

  for (const rp of rentalProps) {
    if (!rp || typeof rp !== 'object' || !rp.id) continue;
    const rpId = String(rp.id);
    if (workspace.properties.some(p => p.id === rpId)) continue;

    const matchingContract = contracts.find((c: any) => String(c.propertyId || '') === rpId && String(c.status || '').toLowerCase() === 'active')
      || contracts.find((c: any) => String(c.propertyId || '') === rpId);
    const label = sanitizeSafeText(rp.name || rp.title || rp.unit || rpId, 140);

    workspace.properties.unshift({
      id: rpId,
      code: sanitizeSafeText(rp.code || rpId.slice(0, 10).toUpperCase(), 24),
      nameEN: label,
      nameAR: sanitizeSafeText(rp.nameAR || label, 140),
      addressEN: sanitizeSafeText(rp.address || rp.city || '', 220),
      addressAR: sanitizeSafeText(rp.addressAR || '', 220),
      unitType: ['Residential', 'Commercial', 'Villa', 'Office'].includes(rp.unitType) ? rp.unitType : 'Residential',
      monthlyRent: sanitizeNumber(matchingContract?.rentAmount ?? rp.defaultRent ?? rp.monthlyRent ?? 0, 0),
      currency: ['EGP', 'USD', 'SAR', 'EUR'].includes(rp.currency) ? rp.currency : 'EGP',
      status: matchingContract ? 'Occupied' : (['Occupied', 'Vacant', 'Maintenance'].includes(rp.status) ? rp.status : 'Vacant'),
      tenantName: sanitizeSafeText(matchingContract?.tenantName || rp.tenantName || '', 120),
      tenantPhone: sanitizeSafeText(matchingContract?.tenantPhone || rp.tenantPhone || '', 40),
      tenantEmail: sanitizeSafeText(matchingContract?.tenantEmail || rp.tenantEmail || '', 120)
    });
    changed = true;
  }

  return changed;
}

function mirrorPropertyToVault(db: any, vaultId: string, unit: PropertyUnitRecord): void {
  const cleanVaultId = (vaultId || 'shared-main-vault').trim().toLowerCase();
  if (!db.vaults) db.vaults = {};
  if (!db.vaults[cleanVaultId]) {
    db.vaults[cleanVaultId] = {
      vaultId: cleanVaultId,
      updatedAt: new Date().toISOString(),
      transactions: [],
      accounts: [],
      accountTransfers: [],
      rentalProperties: [],
      rentalContracts: []
    };
  }
  const vault = db.vaults[cleanVaultId];
  if (!Array.isArray(vault.rentalProperties)) vault.rentalProperties = [];
  const idx = vault.rentalProperties.findIndex((p: any) => String(p?.id) === unit.id);
  const record = {
    id: unit.id,
    code: unit.code,
    name: unit.nameEN,
    nameAR: unit.nameAR,
    address: unit.addressEN,
    unitType: unit.unitType,
    monthlyRent: unit.monthlyRent,
    currency: unit.currency,
    status: unit.status,
    tenantName: unit.tenantName,
    tenantPhone: unit.tenantPhone,
    tenantEmail: unit.tenantEmail
  };
  if (idx >= 0) {
    vault.rentalProperties[idx] = { ...vault.rentalProperties[idx], ...record };
  } else {
    vault.rentalProperties.unshift(record);
  }
  vault.updatedAt = new Date().toISOString();
}

function mirrorReceiptTransactionToVault(db: any, vaultId: string, receipt: PropertyReceiptRecord, removeOnly: boolean = false): void {
  const cleanVaultId = (vaultId || 'shared-main-vault').trim().toLowerCase();
  const vault = db.vaults?.[cleanVaultId];
  if (!vault) return;
  if (!Array.isArray(vault.transactions)) vault.transactions = [];

  const linkedTxId = `tx_${receipt.id}`;
  const existingIdx = vault.transactions.findIndex((t: any) => String(t?.id) === linkedTxId);

  if (removeOnly || receipt.status !== 'Paid') {
    if (existingIdx >= 0) {
      vault.transactions.splice(existingIdx, 1);
      vault.updatedAt = new Date().toISOString();
    }
    return;
  }

  const txRecord = {
    id: linkedTxId,
    date: receipt.paymentDate,
    description: `${receipt.receiptNumber} — ${receipt.tenantName} (${receipt.unitCode})`,
    category: 'Rental Income',
    type: 'income',
    amount: receipt.totalAmount,
    currency: receipt.currency,
    source: 'property-suite',
    receiptId: receipt.id
  };

  if (existingIdx >= 0) {
    vault.transactions[existingIdx] = { ...vault.transactions[existingIdx], ...txRecord };
  } else {
    vault.transactions.unshift(txRecord);
  }
  vault.updatedAt = new Date().toISOString();
}

function getOrCreateWorkspace(
  db: any,
  vaultId: string,
  saveDatabase: (d: any) => boolean,
  isDemoUser: boolean = false
): PropertyWorkspaceData {
  if (!db.propertyWorkspaces) {
    db.propertyWorkspaces = {};
  }
  const cleanVaultId = (vaultId || 'shared-main-vault').trim().toLowerCase();
  const isDemoWorkspace = isDemoUser || cleanVaultId === DEMO_VAULT_ID;
  let dirty = false;
  if (!db.propertyWorkspaces[cleanVaultId]) {
    db.propertyWorkspaces[cleanVaultId] = createDefaultWorkspace(cleanVaultId, isDemoWorkspace);
    dirty = true;
  }
  const workspace: PropertyWorkspaceData = db.propertyWorkspaces[cleanVaultId];
  if (!isDemoWorkspace) {
    const beforeProps = workspace.properties.length;
    workspace.properties = workspace.properties.filter(p => !DEMO_SAMPLE_PROPERTY_IDS.has(p.id));
    if (workspace.properties.length !== beforeProps) dirty = true;

    const beforeRcps = workspace.receipts.length;
    workspace.receipts = workspace.receipts.filter(
      r => !(DEMO_SAMPLE_RECEIPT_IDS.has(r.id) && r.createdBy === 'System Initializer')
    );
    if (workspace.receipts.length !== beforeRcps) dirty = true;
  } else if (workspace.properties.length === 0) {
    const seeded = createDefaultWorkspace(cleanVaultId, true);
    workspace.properties = seeded.properties;
    if (workspace.receipts.length === 0) {
      workspace.receipts = seeded.receipts;
    }
    dirty = true;
  }

  if (syncVaultRentalsIntoWorkspace(db, cleanVaultId, workspace)) {
    dirty = true;
  }
  if (dirty) {
    saveDatabase(db);
  }
  return workspace;
}

function sanitizeSafeText(val: unknown, maxLen: number = 500): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeNumber(val: unknown, min: number = 0, max: number = 100000000): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

function computeReceiptAmounts(
  baseRent: number,
  utilitiesAmount: number,
  securityDepositAmount: number,
  vatRate: number
) {
  const taxableBase = baseRent + utilitiesAmount;
  const vatAmount = Math.round((taxableBase * (vatRate / 100)) * 100) / 100;
  const totalAmount = Math.round((baseRent + utilitiesAmount + securityDepositAmount + vatAmount) * 100) / 100;
  return { vatAmount, totalAmount };
}

function appendStandardAuditEvent(
  db: any,
  user: any,
  action: AuditAction,
  targetId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  saveDatabase: (d: any) => boolean,
  logAdminAction: PropertySuiteDeps['logAdminAction'],
  explicitEventId?: string,
  explicitTimestamp?: string
): StandardizedAuditEvent {
  if (!Array.isArray(db.propertyAuditEvents)) {
    db.propertyAuditEvents = [];
  }

  const rbac = resolveUserRbac(user);
  const event: StandardizedAuditEvent = {
    eventId: explicitEventId && typeof explicitEventId === 'string'
      ? sanitizeSafeText(explicitEventId, 80)
      : `evt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: explicitTimestamp && !Number.isNaN(Date.parse(explicitTimestamp))
      ? new Date(explicitTimestamp).toISOString()
      : new Date().toISOString(),
    actor: {
      userId: String(user.id),
      userName: String(user.name || user.email),
      roles: rbac.roles
    },
    action,
    targetId: sanitizeSafeText(targetId, 120),
    changes: {
      before: before && typeof before === 'object' ? before : null,
      after: after && typeof after === 'object' ? after : null
    }
  };

  db.propertyAuditEvents.unshift(event);
  if (db.propertyAuditEvents.length > 1000) {
    db.propertyAuditEvents = db.propertyAuditEvents.slice(0, 1000);
  }

  logAdminAction(
    String(user.email || user.id),
    action,
    action === 'ROLE_MODIFIED' ? 'user_management' : 'security',
    `Property Suite ${action} on target "${event.targetId}" by ${event.actor.userName}`,
    { eventId: event.eventId, roles: event.actor.roles, targetId: event.targetId }
  );

  saveDatabase(db);
  return event;
}

export function registerPropertySuiteRoutes(app: express.Application, deps: PropertySuiteDeps) {
  const { db, saveDatabase, getAuthenticatedUser, logAdminAction, hashPassword, validateStrongPassword } = deps;

  function requirePrivilege(
    req: express.Request,
    res: express.Response,
    required: PropertyPrivilege
  ): { user: any; rbac: ReturnType<typeof resolveUserRbac> } | null {
    const user = getAuthenticatedUser(req, res);
    if (!user) return null;
    const rbac = resolveUserRbac(user);
    if (!rbac.privileges.includes(required)) {
      res.status(403).json({
        ok: false,
        error: `Privilege Forbidden: Missing required permission "${required}".`,
        requiredPrivilege: required
      });
      return null;
    }
    return { user, rbac };
  }

  // 1. Get Property Portfolio, Receipts, Landlord Info & Template
  app.get('/api/property-suite/workspace', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;
      const vaultId = user.vaultId || 'shared-main-vault';
      const workspace = getOrCreateWorkspace(db, vaultId, saveDatabase, Boolean(user.isDemo));
      const rbac = resolveUserRbac(user);
      res.json({
        ok: true,
        workspace,
        rbac
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to load property workspace.' });
    }
  });

  // 2. Properties / Units Management
  app.post('/api/property-suite/properties', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;
      const rbac = resolveUserRbac(user);
      if (!rbac.privileges.includes('receipt:create') && !rbac.privileges.includes('receipt:edit_data')) {
        return res.status(403).json({
          ok: false,
          error: 'Privilege Forbidden: Creating a property unit requires "receipt:create" or "receipt:edit_data".'
        });
      }

      const workspace = getOrCreateWorkspace(db, user.vaultId || 'shared-main-vault', saveDatabase, Boolean(user.isDemo));
      const body = req.body || {};
      const nameEN = sanitizeSafeText(body.nameEN, 140);
      if (!nameEN) {
        return res.status(400).json({ ok: false, error: 'Property English name is required.' });
      }

      const unit: PropertyUnitRecord = {
        id: 'prop_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        code: sanitizeSafeText(body.code || `PI-${workspace.properties.length + 101}`, 24),
        nameEN,
        nameAR: sanitizeSafeText(body.nameAR || nameEN, 140),
        addressEN: sanitizeSafeText(body.addressEN, 220),
        addressAR: sanitizeSafeText(body.addressAR, 220),
        unitType: ['Residential', 'Commercial', 'Villa', 'Office'].includes(body.unitType) ? body.unitType : 'Residential',
        monthlyRent: sanitizeNumber(body.monthlyRent, 0),
        currency: ['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency) ? body.currency : 'EGP',
        status: ['Occupied', 'Vacant', 'Maintenance'].includes(body.status) ? body.status : 'Occupied',
        tenantName: sanitizeSafeText(body.tenantName, 120),
        tenantPhone: sanitizeSafeText(body.tenantPhone, 40),
        tenantEmail: sanitizeSafeText(body.tenantEmail, 120)
      };

      workspace.properties.unshift(unit);
      workspace.updatedAt = new Date().toISOString();
      mirrorPropertyToVault(db, user.vaultId || 'shared-main-vault', unit);
      saveDatabase(db);
      res.status(201).json({ ok: true, property: unit });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to add property unit.' });
    }
  });

  app.put('/api/property-suite/properties/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;
      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const target = workspace.properties.find(p => p.id === req.params.id);
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Property unit not found.' });
      }
      const body = req.body || {};
      if (body.code !== undefined) target.code = sanitizeSafeText(body.code, 24);
      if (body.nameEN !== undefined && sanitizeSafeText(body.nameEN, 140)) target.nameEN = sanitizeSafeText(body.nameEN, 140);
      if (body.nameAR !== undefined) target.nameAR = sanitizeSafeText(body.nameAR, 140);
      if (body.addressEN !== undefined) target.addressEN = sanitizeSafeText(body.addressEN, 220);
      if (body.addressAR !== undefined) target.addressAR = sanitizeSafeText(body.addressAR, 220);
      if (['Residential', 'Commercial', 'Villa', 'Office'].includes(body.unitType)) target.unitType = body.unitType;
      if (body.monthlyRent !== undefined) target.monthlyRent = sanitizeNumber(body.monthlyRent, 0);
      if (['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency)) target.currency = body.currency;
      if (['Occupied', 'Vacant', 'Maintenance'].includes(body.status)) target.status = body.status;
      if (body.tenantName !== undefined) target.tenantName = sanitizeSafeText(body.tenantName, 120);
      if (body.tenantPhone !== undefined) target.tenantPhone = sanitizeSafeText(body.tenantPhone, 40);
      if (body.tenantEmail !== undefined) target.tenantEmail = sanitizeSafeText(body.tenantEmail, 120);

      workspace.updatedAt = new Date().toISOString();
      mirrorPropertyToVault(db, ctx.user.vaultId || 'shared-main-vault', target);
      saveDatabase(db);
      res.json({ ok: true, property: target });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update property unit.' });
    }
  });

  // 3. Create Receipt (Privilege: receipt:create)
  app.post('/api/property-suite/receipts', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:create');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const body = req.body || {};
      const tenantName = sanitizeSafeText(body.tenantName, 120);
      if (!tenantName) {
        return res.status(400).json({ ok: false, error: 'Tenant name is required to issue a receipt.' });
      }

      const matchedProperty = workspace.properties.find(p => p.id === body.propertyId);
      const baseRent = sanitizeNumber(body.baseRent, 0);
      const utilitiesAmount = sanitizeNumber(body.utilitiesAmount, 0);
      const securityDepositAmount = sanitizeNumber(body.securityDepositAmount, 0);
      const vatRate = sanitizeNumber(body.vatRate, 0, 50);
      const { vatAmount, totalAmount } = computeReceiptAmounts(baseRent, utilitiesAmount, securityDepositAmount, vatRate);

      const seqNum = String(workspace.receipts.length + 1).padStart(4, '0');
      const now = new Date().toISOString();
      const customFieldValues: Record<string, string> = {};
      if (body.customFieldValues && typeof body.customFieldValues === 'object') {
        for (const [k, v] of Object.entries(body.customFieldValues)) {
          customFieldValues[sanitizeSafeText(k, 60)] = sanitizeSafeText(v, 240);
        }
      }

      const receipt: PropertyReceiptRecord = {
        id: 'rcp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        receiptNumber: sanitizeSafeText(body.receiptNumber || `PI-${new Date().getFullYear()}-${seqNum}`, 40),
        propertyId: matchedProperty ? matchedProperty.id : sanitizeSafeText(body.propertyId || 'custom', 60),
        propertyNameEN: matchedProperty ? matchedProperty.nameEN : sanitizeSafeText(body.propertyNameEN || 'Custom Property', 140),
        propertyNameAR: matchedProperty ? matchedProperty.nameAR : sanitizeSafeText(body.propertyNameAR || body.propertyNameEN || 'وحدة عقارية', 140),
        unitCode: matchedProperty ? matchedProperty.code : sanitizeSafeText(body.unitCode || 'UNIT', 24),
        tenantName,
        tenantPhone: sanitizeSafeText(body.tenantPhone, 40),
        tenantEmail: sanitizeSafeText(body.tenantEmail, 120),
        paymentDate: sanitizeSafeText(body.paymentDate || now.slice(0, 10), 20),
        billingPeriod: sanitizeSafeText(body.billingPeriod || now.slice(0, 7), 60),
        category: ['Monthly Rent', 'Security Deposit', 'Utilities Settlement', 'Maintenance Fee', 'Contract Renewal'].includes(body.category)
          ? body.category
          : 'Monthly Rent',
        paymentMethod: ['Bank Transfer', 'Instapay', 'Cash', 'Cheque', 'Card'].includes(body.paymentMethod)
          ? body.paymentMethod
          : 'Bank Transfer',
        baseRent,
        utilitiesAmount,
        securityDepositAmount,
        vatRate,
        vatAmount,
        totalAmount,
        currency: ['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency) ? body.currency : (matchedProperty?.currency || 'EGP'),
        status: ['Paid', 'Pending', 'Overdue', 'Refunded'].includes(body.status) ? body.status : 'Paid',
        notesEN: sanitizeSafeText(body.notesEN, 500),
        notesAR: sanitizeSafeText(body.notesAR, 500),
        customFieldValues,
        dispatchHistory: [],
        createdAt: now,
        createdBy: String(ctx.user.name || ctx.user.email),
        updatedAt: now
      };

      workspace.receipts.unshift(receipt);
      workspace.updatedAt = now;
      mirrorReceiptTransactionToVault(db, ctx.user.vaultId || 'shared-main-vault', receipt, false);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'RECEIPT_CREATED',
        receipt.id,
        null,
        {
          receiptNumber: receipt.receiptNumber,
          tenantName: receipt.tenantName,
          propertyNameEN: receipt.propertyNameEN,
          totalAmount: receipt.totalAmount,
          currency: receipt.currency,
          status: receipt.status
        },
        saveDatabase,
        logAdminAction
      );

      res.status(201).json({ ok: true, receipt, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to create receipt.' });
    }
  });

  // 4. Edit Receipt (Privilege: receipt:edit_data)
  app.put('/api/property-suite/receipts/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const existing = workspace.receipts.find(r => r.id === req.params.id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'Receipt not found.' });
      }

      const beforeSnapshot = {
        receiptNumber: existing.receiptNumber,
        tenantName: existing.tenantName,
        propertyNameEN: existing.propertyNameEN,
        baseRent: existing.baseRent,
        utilitiesAmount: existing.utilitiesAmount,
        securityDepositAmount: existing.securityDepositAmount,
        vatRate: existing.vatRate,
        totalAmount: existing.totalAmount,
        status: existing.status,
        paymentMethod: existing.paymentMethod
      };

      const body = req.body || {};
      const matchedProperty = body.propertyId
        ? workspace.properties.find(p => p.id === body.propertyId)
        : undefined;

      if (body.tenantName !== undefined && sanitizeSafeText(body.tenantName, 120)) {
        existing.tenantName = sanitizeSafeText(body.tenantName, 120);
      }
      if (body.tenantPhone !== undefined) existing.tenantPhone = sanitizeSafeText(body.tenantPhone, 40);
      if (body.tenantEmail !== undefined) existing.tenantEmail = sanitizeSafeText(body.tenantEmail, 120);
      if (matchedProperty) {
        existing.propertyId = matchedProperty.id;
        existing.propertyNameEN = matchedProperty.nameEN;
        existing.propertyNameAR = matchedProperty.nameAR;
        existing.unitCode = matchedProperty.code;
      } else {
        if (body.propertyNameEN !== undefined) existing.propertyNameEN = sanitizeSafeText(body.propertyNameEN, 140);
        if (body.propertyNameAR !== undefined) existing.propertyNameAR = sanitizeSafeText(body.propertyNameAR, 140);
      }
      if (body.paymentDate !== undefined) existing.paymentDate = sanitizeSafeText(body.paymentDate, 20);
      if (body.billingPeriod !== undefined) existing.billingPeriod = sanitizeSafeText(body.billingPeriod, 60);
      if (['Monthly Rent', 'Security Deposit', 'Utilities Settlement', 'Maintenance Fee', 'Contract Renewal'].includes(body.category)) {
        existing.category = body.category;
      }
      if (['Bank Transfer', 'Instapay', 'Cash', 'Cheque', 'Card'].includes(body.paymentMethod)) {
        existing.paymentMethod = body.paymentMethod;
      }
      if (['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency)) existing.currency = body.currency;
      if (['Paid', 'Pending', 'Overdue', 'Refunded'].includes(body.status)) existing.status = body.status;
      if (body.notesEN !== undefined) existing.notesEN = sanitizeSafeText(body.notesEN, 500);
      if (body.notesAR !== undefined) existing.notesAR = sanitizeSafeText(body.notesAR, 500);

      if (body.baseRent !== undefined) existing.baseRent = sanitizeNumber(body.baseRent, 0);
      if (body.utilitiesAmount !== undefined) existing.utilitiesAmount = sanitizeNumber(body.utilitiesAmount, 0);
      if (body.securityDepositAmount !== undefined) existing.securityDepositAmount = sanitizeNumber(body.securityDepositAmount, 0);
      if (body.vatRate !== undefined) existing.vatRate = sanitizeNumber(body.vatRate, 0, 50);

      const recalculated = computeReceiptAmounts(
        existing.baseRent,
        existing.utilitiesAmount,
        existing.securityDepositAmount,
        existing.vatRate
      );
      existing.vatAmount = recalculated.vatAmount;
      existing.totalAmount = recalculated.totalAmount;

      if (body.customFieldValues && typeof body.customFieldValues === 'object') {
        const nextCustom: Record<string, string> = {};
        for (const [k, v] of Object.entries(body.customFieldValues)) {
          nextCustom[sanitizeSafeText(k, 60)] = sanitizeSafeText(v, 240);
        }
        existing.customFieldValues = nextCustom;
      }

      existing.updatedAt = new Date().toISOString();
      workspace.updatedAt = existing.updatedAt;
      mirrorReceiptTransactionToVault(db, ctx.user.vaultId || 'shared-main-vault', existing, false);

      const afterSnapshot = {
        receiptNumber: existing.receiptNumber,
        tenantName: existing.tenantName,
        propertyNameEN: existing.propertyNameEN,
        baseRent: existing.baseRent,
        utilitiesAmount: existing.utilitiesAmount,
        securityDepositAmount: existing.securityDepositAmount,
        vatRate: existing.vatRate,
        totalAmount: existing.totalAmount,
        status: existing.status,
        paymentMethod: existing.paymentMethod
      };

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'RECEIPT_EDITED',
        existing.id,
        beforeSnapshot,
        afterSnapshot,
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, receipt: existing, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update receipt.' });
    }
  });

  // 5. Delete Receipt (Privilege: receipt:edit_data)
  app.delete('/api/property-suite/receipts/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const index = workspace.receipts.findIndex(r => r.id === req.params.id);
      if (index === -1) {
        return res.status(404).json({ ok: false, error: 'Receipt not found.' });
      }

      const [removed] = workspace.receipts.splice(index, 1);
      workspace.updatedAt = new Date().toISOString();
      mirrorReceiptTransactionToVault(db, ctx.user.vaultId || 'shared-main-vault', removed, true);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'RECEIPT_DELETED',
        removed.id,
        {
          receiptNumber: removed.receiptNumber,
          tenantName: removed.tenantName,
          totalAmount: removed.totalAmount,
          currency: removed.currency,
          status: removed.status
        },
        null,
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, deletedId: removed.id, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to delete receipt.' });
    }
  });

  // 6. Dispatch Receipt (Print / PDF / WhatsApp / Email) (Privilege: receipt:dispatch)
  app.post('/api/property-suite/receipts/:id/dispatch', async (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:dispatch');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const receipt = workspace.receipts.find(r => r.id === req.params.id);
      if (!receipt) {
        return res.status(404).json({ ok: false, error: 'Receipt not found.' });
      }

      const channel = (['Print', 'PDF', 'WhatsApp', 'Email'].includes(req.body?.channel)
        ? req.body.channel
        : 'Print') as ReceiptDispatchLog['channel'];
      const recipient = sanitizeSafeText(
        req.body?.recipient ||
        (channel === 'Email' ? receipt.tenantEmail : channel === 'WhatsApp' ? receipt.tenantPhone : receipt.tenantName),
        140
      );

      let deliveryStatus = 'recorded';
      if (channel === 'Email' && recipient && deps.dispatchOutboundEmail && deps.isEmailTransportConfigured?.()) {
        const subject = `${workspace.template.landlordNameEN} — ${workspace.template.headerTitleEN} (${receipt.receiptNumber})`;
        const text =
          `${workspace.template.landlordNameEN} / ${workspace.template.landlordNameAR}\n` +
          `${workspace.template.headerTitleEN} #${receipt.receiptNumber}\n\n` +
          `Tenant: ${receipt.tenantName}\n` +
          `Property: ${receipt.propertyNameEN} (${receipt.unitCode})\n` +
          `Period: ${receipt.billingPeriod}\n` +
          `Total Received: ${receipt.totalAmount.toLocaleString('en-US')} ${receipt.currency}\n` +
          `Payment Method: ${receipt.paymentMethod} (${receipt.status})\n` +
          `Notes: ${receipt.notesEN || '-'}`;
        const html = `<div style="font-family:sans-serif;max-width:600px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 8px;">${workspace.template.landlordNameEN} — Official Receipt</h2>
          <p style="color:#475569;margin:0 0 16px;">Receipt No: <strong>${receipt.receiptNumber}</strong></p>
          <p><strong>Tenant:</strong> ${receipt.tenantName}<br/>
          <strong>Property:</strong> ${receipt.propertyNameEN} (${receipt.unitCode})<br/>
          <strong>Billing Period:</strong> ${receipt.billingPeriod}<br/>
          <strong>Total Amount:</strong> ${receipt.totalAmount.toLocaleString('en-US')} ${receipt.currency}</p>
        </div>`;
        const emailOutcome = await deps.dispatchOutboundEmail({ to: recipient, subject, text, html });
        deliveryStatus = emailOutcome.status;
      } else if (channel === 'Email' && recipient) {
        deliveryStatus = 'ready_client_mailto';
      }

      const dispatchLog: ReceiptDispatchLog = {
        id: 'dsp_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        channel,
        recipient: recipient || receipt.tenantName,
        dispatchedAt: new Date().toISOString(),
        dispatchedBy: String(ctx.user.name || ctx.user.email),
        deliveryStatus
      };

      receipt.dispatchHistory.unshift(dispatchLog);
      receipt.updatedAt = dispatchLog.dispatchedAt;

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'RECEIPT_DISPATCHED',
        receipt.id,
        null,
        {
          receiptNumber: receipt.receiptNumber,
          channel,
          recipient: dispatchLog.recipient,
          deliveryStatus
        },
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, dispatchLog, receipt, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to record receipt dispatch.' });
    }
  });

  // 7. Customize Bilingual Template (Privilege: template:customize)
  app.put('/api/property-suite/template', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'template:customize');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const prevTemplate = JSON.parse(JSON.stringify(workspace.template));
      const body = req.body || {};

      const nextTemplate: ReceiptTemplateConfig = {
        ...workspace.template,
        landlordNameEN: sanitizeSafeText(body.landlordNameEN || workspace.template.landlordNameEN, 120),
        landlordNameAR: sanitizeSafeText(body.landlordNameAR || workspace.template.landlordNameAR, 120),
        portfolioTitleEN: sanitizeSafeText(body.portfolioTitleEN || workspace.template.portfolioTitleEN, 160),
        portfolioTitleAR: sanitizeSafeText(body.portfolioTitleAR || workspace.template.portfolioTitleAR, 160),
        headerTitleEN: sanitizeSafeText(body.headerTitleEN || workspace.template.headerTitleEN, 160),
        headerTitleAR: sanitizeSafeText(body.headerTitleAR || workspace.template.headerTitleAR, 160),
        taxIdLabel: sanitizeSafeText(body.taxIdLabel ?? workspace.template.taxIdLabel, 80),
        showVatModule: typeof body.showVatModule === 'boolean' ? body.showVatModule : workspace.template.showVatModule,
        defaultVatPercent: body.defaultVatPercent !== undefined
          ? sanitizeNumber(body.defaultVatPercent, 0, 50)
          : workspace.template.defaultVatPercent,
        showSecurityDepositModule: typeof body.showSecurityDepositModule === 'boolean'
          ? body.showSecurityDepositModule
          : workspace.template.showSecurityDepositModule,
        showUtilitiesModule: typeof body.showUtilitiesModule === 'boolean'
          ? body.showUtilitiesModule
          : workspace.template.showUtilitiesModule,
        footerNoteEN: sanitizeSafeText(body.footerNoteEN ?? workspace.template.footerNoteEN, 400),
        footerNoteAR: sanitizeSafeText(body.footerNoteAR ?? workspace.template.footerNoteAR, 400),
        labels: { ...workspace.template.labels },
        customFields: Array.isArray(body.customFields)
          ? body.customFields.slice(0, 15).map((cf: any, idx: number) => ({
              id: sanitizeSafeText(cf?.id || `cf_${Date.now()}_${idx}`, 60),
              key: sanitizeSafeText(cf?.key || `field_${idx + 1}`, 60).replace(/[^a-zA-Z0-9_]/g, '_'),
              labelEN: sanitizeSafeText(cf?.labelEN || `Field ${idx + 1}`, 100),
              labelAR: sanitizeSafeText(cf?.labelAR || `حقل ${idx + 1}`, 100),
              type: ['text', 'number', 'date'].includes(cf?.type) ? cf.type : 'text',
              required: Boolean(cf?.required),
              enabled: cf?.enabled !== false
            }))
          : workspace.template.customFields,
        updatedAt: new Date().toISOString()
      };

      if (body.labels && typeof body.labels === 'object') {
        for (const [k, pair] of Object.entries(body.labels)) {
          const cleanKey = sanitizeSafeText(k, 40);
          if (pair && typeof pair === 'object') {
            nextTemplate.labels[cleanKey] = {
              en: sanitizeSafeText((pair as any).en, 100),
              ar: sanitizeSafeText((pair as any).ar, 100)
            };
          }
        }
      }

      workspace.template = nextTemplate;
      workspace.landlord.nameEN = nextTemplate.landlordNameEN;
      workspace.landlord.nameAR = nextTemplate.landlordNameAR;
      workspace.updatedAt = nextTemplate.updatedAt;

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'TEMPLATE_UPDATED',
        `template_${workspace.vaultId}`,
        {
          showVatModule: prevTemplate.showVatModule,
          defaultVatPercent: prevTemplate.defaultVatPercent,
          showSecurityDepositModule: prevTemplate.showSecurityDepositModule,
          showUtilitiesModule: prevTemplate.showUtilitiesModule,
          customFieldsCount: prevTemplate.customFields?.length || 0,
          headerTitleEN: prevTemplate.headerTitleEN
        },
        {
          showVatModule: nextTemplate.showVatModule,
          defaultVatPercent: nextTemplate.defaultVatPercent,
          showSecurityDepositModule: nextTemplate.showSecurityDepositModule,
          showUtilitiesModule: nextTemplate.showUtilitiesModule,
          customFieldsCount: nextTemplate.customFields?.length || 0,
          headerTitleEN: nextTemplate.headerTitleEN
        },
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, template: nextTemplate, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update template.' });
    }
  });

  // 8. Admin RBAC Users Directory & Role Assignment (Privilege: admin:manage_roles)
  app.get('/api/property-suite/rbac/users', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'admin:manage_roles');
      if (!ctx) return;

      const caller = ctx.user;
      const isMaster = !caller.isDemo && (!!caller.isMainAdmin || caller.role === 'main_admin');
      const vaultUsers = Object.values(db.users || {})
        .filter((u: any) => isMaster || u.vaultId === caller.vaultId || u.parentId === caller.id || u.id === caller.id)
        .map((u: any) => {
          const rbac = resolveUserRbac(u);
          return {
            id: u.id,
            name: u.name,
            email: u.email,
            baseRole: u.role,
            status: u.status || 'active',
            isPrimary: !!u.isPrimary,
            isMainAdmin: !u.isDemo && (!!u.isMainAdmin || u.role === 'main_admin'),
            roles: rbac.roles,
            responsibilities: rbac.responsibilities,
            privileges: rbac.privileges,
            lastLogin: u.lastLogin
          };
        });

      res.json({ ok: true, users: vaultUsers });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to load RBAC users.' });
    }
  });

  app.post('/api/property-suite/rbac/users', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'admin:manage_roles');
      if (!ctx) return;

      const { name, email, password, roles, responsibilities, privileges } = req.body || {};
      const cleanName = sanitizeSafeText(name, 100);
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ ok: false, error: 'Valid name and email address are required.' });
      }
      const pwdCheck = validateStrongPassword(String(password || ''));
      if (!pwdCheck.valid) {
        return res.status(400).json({ ok: false, error: pwdCheck.message || 'Password does not meet complexity rules.' });
      }

      const duplicate = Object.values(db.users || {}).find((u: any) => u.email.toLowerCase() === cleanEmail);
      if (duplicate) {
        return res.status(409).json({ ok: false, error: 'A user with this email already exists.' });
      }

      const validPrivs = Array.isArray(privileges)
        ? privileges.filter((p: unknown): p is PropertyPrivilege => ALL_PRIVILEGES.includes(p as PropertyPrivilege))
        : ['receipt:create', 'receipt:dispatch'];

      const validRoles = Array.isArray(roles) && roles.length > 0
        ? roles.map((r: unknown) => sanitizeSafeText(r, 60)).filter(Boolean)
        : ['Leasing Coordinator'];

      const validResponsibilities = Array.isArray(responsibilities)
        ? responsibilities.map((r: unknown) => sanitizeSafeText(r, 180)).filter(Boolean)
        : ['Standard workspace receipts & tenant operations'];

      const salt = crypto.randomBytes(16).toString('hex');
      const userId = 'usr_prop_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
      const newUser = {
        id: userId,
        name: cleanName,
        email: cleanEmail,
        passwordHash: hashPassword(String(password), salt),
        salt,
        tier: ctx.user.tier || 'Enterprise Tier',
        role: validPrivs.includes('receipt:edit_data') ? 'manager' : 'member',
        isPrimary: false,
        parentId: ctx.user.isPrimary ? ctx.user.id : (ctx.user.parentId || ctx.user.id),
        vaultId: ctx.user.vaultId || 'shared-main-vault',
        roles: validRoles,
        responsibilities: validResponsibilities,
        privileges: Array.from(new Set(validPrivs)),
        status: 'active',
        propertyRole: 'landlord',
        mustChangePassword: false,
        createdAt: new Date().toISOString(),
        lastLogin: ''
      };

      if (!db.users) db.users = {};
      db.users[userId] = newUser;

      const rbac = resolveUserRbac(newUser);
      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'ROLE_MODIFIED',
        userId,
        null,
        {
          userName: newUser.name,
          roles: rbac.roles,
          responsibilities: rbac.responsibilities,
          privileges: rbac.privileges
        },
        saveDatabase,
        logAdminAction
      );

      res.status(201).json({
        ok: true,
        user: {
          id: newUser.id,
          name: newUser.name,
          email: newUser.email,
          baseRole: newUser.role,
          status: newUser.status,
          ...rbac
        },
        auditEvent
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to provision user.' });
    }
  });

  app.put('/api/property-suite/rbac/users/:userId', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'admin:manage_roles');
      if (!ctx) return;

      const targetUser = (db.users || {})[req.params.userId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'Target user not found.' });
      }

      const isMaster = !ctx.user.isDemo && (!!ctx.user.isMainAdmin || ctx.user.role === 'main_admin');
      const sameWorkspace = targetUser.vaultId === ctx.user.vaultId || targetUser.parentId === ctx.user.id || targetUser.id === ctx.user.id;
      if (!isMaster && !sameWorkspace) {
        return res.status(403).json({ ok: false, error: 'Access forbidden: Cannot modify users outside your workspace.' });
      }

      const beforeRbac = resolveUserRbac(targetUser);
      const body = req.body || {};

      if (Array.isArray(body.roles) && body.roles.length > 0) {
        targetUser.roles = body.roles.map((r: unknown) => sanitizeSafeText(r, 60)).filter(Boolean);
      }
      if (Array.isArray(body.responsibilities)) {
        targetUser.responsibilities = body.responsibilities.map((r: unknown) => sanitizeSafeText(r, 180)).filter(Boolean);
      }
      if (Array.isArray(body.privileges)) {
        let nextPrivs = body.privileges.filter((p: unknown): p is PropertyPrivilege =>
          ALL_PRIVILEGES.includes(p as PropertyPrivilege)
        );
        if (!targetUser.isDemo && (targetUser.isMainAdmin || targetUser.role === 'main_admin')) {
          if (!nextPrivs.includes('admin:manage_roles')) nextPrivs.push('admin:manage_roles');
          if (!nextPrivs.includes('audit:view')) nextPrivs.push('audit:view');
        }
        if (targetUser.isDemo) {
          nextPrivs = nextPrivs.filter((p: PropertyPrivilege) => p !== 'admin:manage_roles');
        }
        targetUser.privileges = Array.from(new Set(nextPrivs));
      }

      const afterRbac = resolveUserRbac(targetUser);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'ROLE_MODIFIED',
        targetUser.id,
        {
          userName: targetUser.name,
          roles: beforeRbac.roles,
          responsibilities: beforeRbac.responsibilities,
          privileges: beforeRbac.privileges
        },
        {
          userName: targetUser.name,
          roles: afterRbac.roles,
          responsibilities: afterRbac.responsibilities,
          privileges: afterRbac.privileges
        },
        saveDatabase,
        logAdminAction
      );

      res.json({
        ok: true,
        user: {
          id: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          baseRole: targetUser.role,
          status: targetUser.status || 'active',
          isPrimary: !!targetUser.isPrimary,
          isMainAdmin: !targetUser.isDemo && (!!targetUser.isMainAdmin || targetUser.role === 'main_admin'),
          ...afterRbac
        },
        auditEvent
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update user roles and privileges.' });
    }
  });

  // 9. Standardized Audit Log Service Endpoints (/api/audit-logs)
  app.get('/api/audit-logs', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'audit:view');
      if (!ctx) return;

      const events: StandardizedAuditEvent[] = Array.isArray(db.propertyAuditEvents) ? db.propertyAuditEvents : [];
      const actionFilter = sanitizeSafeText(req.query.action, 40);
      const searchFilter = sanitizeSafeText(req.query.search, 80).toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

      const filtered = events.filter(ev => {
        if (actionFilter && actionFilter !== 'ALL' && ev.action !== actionFilter) return false;
        if (searchFilter) {
          const haystack = `${ev.eventId} ${ev.action} ${ev.targetId} ${ev.actor?.userName} ${ev.actor?.userId} ${(ev.actor?.roles || []).join(' ')}`.toLowerCase();
          if (!haystack.includes(searchFilter)) return false;
        }
        return true;
      }).slice(0, limit);

      res.json({ ok: true, events: filtered, total: events.length });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to fetch audit logs.' });
    }
  });

  app.post('/api/audit-logs', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      const body = req.body || {};
      const action = body.action as AuditAction;
      if (!VALID_AUDIT_ACTIONS.includes(action)) {
        return res.status(400).json({ ok: false, error: 'Invalid audit event action type.' });
      }
      const targetId = sanitizeSafeText(body.targetId, 120);
      if (!targetId) {
        return res.status(400).json({ ok: false, error: 'Audit event requires targetId.' });
      }

      // Server always derives authoritative actor identity from authenticated session token
      const before = body.changes?.before && typeof body.changes.before === 'object' ? body.changes.before : null;
      const after = body.changes?.after && typeof body.changes.after === 'object' ? body.changes.after : null;

      const event = appendStandardAuditEvent(
        db,
        user,
        action,
        targetId,
        before,
        after,
        saveDatabase,
        logAdminAction,
        body.eventId,
        body.timestamp
      );

      res.status(201).json({ ok: true, event });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to record audit event.' });
    }
  });

  // 10. Server-Side Gemini API Assistant Endpoint (Never exposes API key to client)
  app.post('/api/gemini/receipt-assist', async (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      const rbac = resolveUserRbac(user);
      const mode = sanitizeSafeText(req.body?.mode || 'parse_entry', 40);
      if (mode === 'parse_entry' && !rbac.privileges.includes('receipt:create') && !rbac.privileges.includes('receipt:edit_data')) {
        return res.status(403).json({
          ok: false,
          error: 'Privilege Forbidden: Smart receipt extraction requires "receipt:create" or "receipt:edit_data".'
        });
      }

      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({
          ok: false,
          error: 'Gemini API key is not configured on the server environment.'
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });

      const workspace = getOrCreateWorkspace(db, user.vaultId || 'shared-main-vault', saveDatabase, Boolean(user.isDemo));

      if (mode === 'parse_entry') {
        const promptText = sanitizeSafeText(req.body?.prompt, 1200);
        if (!promptText) {
          return res.status(400).json({ ok: false, error: 'Please provide payment text to extract.' });
        }

        const propertyDirectory = workspace.properties.map(p => ({
          id: p.id,
          code: p.code,
          nameEN: p.nameEN,
          nameAR: p.nameAR,
          tenantName: p.tenantName,
          monthlyRent: p.monthlyRent,
          currency: p.currency
        }));

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Extract structured property payment receipt fields from this landlord note:\n"${promptText}"\n\nKnown properties directory:\n${JSON.stringify(propertyDirectory)}`,
          config: {
            systemInstruction:
              'You are a bilingual (English and Arabic) property management financial assistant for Landlord Peter Iskander. ' +
              'Extract accurate payment amounts, matching propertyId if one matches the portfolio, payment method, billing period, ' +
              'and produce concise bilingual notesEN (max 20 words) and notesAR (max 20 words in formal Arabic). ' +
              'Default currency to EGP if unspecified.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                propertyId: { type: Type.STRING },
                tenantName: { type: Type.STRING },
                baseRent: { type: Type.NUMBER },
                utilitiesAmount: { type: Type.NUMBER },
                securityDepositAmount: { type: Type.NUMBER },
                vatRate: { type: Type.NUMBER },
                paymentMethod: { type: Type.STRING },
                category: { type: Type.STRING },
                billingPeriod: { type: Type.STRING },
                currency: { type: Type.STRING },
                notesEN: { type: Type.STRING },
                notesAR: { type: Type.STRING }
              },
              required: ['tenantName', 'baseRent', 'paymentMethod', 'notesEN', 'notesAR']
            }
          }
        });

        const parsed = JSON.parse(response.text || '{}');
        return res.json({ ok: true, mode, extracted: parsed });
      }

      if (mode === 'bilingual_notes') {
        const contextText = sanitizeSafeText(req.body?.prompt, 1200);
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Draft a crisp official bilingual receipt clause & tenant message for:\n${contextText}`,
          config: {
            systemInstruction:
              'You draft formal property rental receipt notes in English and Egyptian/Modern Standard Arabic for Landlord Peter Iskander. ' +
              'Keep notesEN and notesAR concise (1-2 sentences each) and whatsappMessage brief and polite.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                notesEN: { type: Type.STRING },
                notesAR: { type: Type.STRING },
                whatsappMessage: { type: Type.STRING }
              },
              required: ['notesEN', 'notesAR', 'whatsappMessage']
            }
          }
        });
        const draft = JSON.parse(response.text || '{}');
        return res.json({ ok: true, mode, draft });
      }

      // Default mode: portfolio_brief
      const summaryStats = {
        landlord: workspace.landlord.nameEN,
        propertiesCount: workspace.properties.length,
        occupiedUnits: workspace.properties.filter(p => p.status === 'Occupied').length,
        vacantUnits: workspace.properties.filter(p => p.status === 'Vacant').length,
        receipts: workspace.receipts.slice(0, 25).map(r => ({
          receiptNumber: r.receiptNumber,
          unitCode: r.unitCode,
          tenantName: r.tenantName,
          totalAmount: r.totalAmount,
          currency: r.currency,
          status: r.status,
          billingPeriod: r.billingPeriod
        }))
      };

      const briefResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Summarize collection performance and action items for Landlord Peter Iskander:\n${JSON.stringify(summaryStats)}`,
        config: {
          systemInstruction:
            'You are a concise real-estate CFO advisor for Landlord Peter Iskander. Provide a sharp 3-bullet executive financial brief ' +
            '(total collection insight, overdue/pending watch, occupancy optimization) in under 90 words total.'
        }
      });

      return res.json({ ok: true, mode: 'portfolio_brief', brief: (briefResponse.text || '').trim() });
    } catch (err: any) {
      console.error('[Gemini Receipt Assist Error]', err?.message || err);
      res.status(500).json({ ok: false, error: 'AI assistant request failed. Please try again.' });
    }
  });
}
