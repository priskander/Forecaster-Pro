import express from 'express';
import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  ContractClauseItem,
  LeaseContractRecord,
  LeaseContractTemplate,
  TenantProfile
} from '../src/types/propertyReceipt.ts';
import {
  computeLeaseDurationAR,
  createDefaultContractTemplate,
  getArabicWeekday,
  numberToArabicWords,
  STANDARD_FURNISHED_INVENTORY_ITEMS
} from '../src/utils/contractTemplate.ts';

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
  | 'ROLE_MODIFIED'
  | 'CONTRACT_CREATED'
  | 'CONTRACT_UPDATED'
  | 'CONTRACT_DELETED'
  | 'CONTRACT_TEMPLATE_UPDATED';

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
  unitNumber?: string;
  floorNumber?: string;
  usagePurposeAR?: string;
  unitType: 'Residential' | 'Commercial' | 'Villa' | 'Office';
  monthlyRent: number;
  defaultSecurityDeposit?: number;
  currency: 'EGP' | 'USD' | 'SAR' | 'EUR';
  status: 'Occupied' | 'Vacant' | 'Maintenance';
  tenantId?: string;
  tenantName: string;
  tenantPhone: string;
  tenantEmail: string;
  tenantNationalId?: string;
  tenantIdIssuePlace?: string;
  tenantNationalityAR?: string;
  tenantReligionAR?: string;
  tenantAddressAR?: string;
  inventoryItems?: string[];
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
  coverageStart?: string;
  coverageEnd?: string;
  coverageMode?: 'advance' | 'arrears';
  rentalTerm?: string;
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
  accountId?: string;
  accountName?: string;
  accountNameAR?: string;
  paymentMethodId?: string;
  tenantScope?: 'same_workspace' | 'another_workspace' | 'external';
  sourceWorkspaceId?: string;
  sourceWorkspaceName?: string;
  externalTenantRef?: string;
  sourceReceiptId?: string;
  taxPaidBy?: 'landlord' | 'tenant' | string;
  taxTransactionId?: string;
  rentalGroupId?: string;
  contractId?: string | null;
  linkedTransactionId?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface PropertyWorkspaceData {
  vaultId: string;
  landlord: {
    nameEN: string;
    nameAR: string;
    nationalId?: string;
    nationalityAR?: string;
    religionAR?: string;
    addressAR?: string;
    instapayPhone?: string;
    taxRegNo: string;
    contactPhone: string;
    contactEmail: string;
    status?: 'active' | 'pending';
  };
  tenants?: TenantProfile[];
  properties: PropertyUnitRecord[];
  receipts: PropertyReceiptRecord[];
  template: ReceiptTemplateConfig;
  contractTemplate?: LeaseContractTemplate;
  contracts?: LeaseContractRecord[];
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
  'ROLE_MODIFIED',
  'CONTRACT_CREATED',
  'CONTRACT_UPDATED',
  'CONTRACT_DELETED',
  'CONTRACT_TEMPLATE_UPDATED'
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
  // Platform authority is never inferred from legacy flags or role labels.
  const isMainAdmin = !isDemo && user.platformRole === 'super_admin';
  // Legacy workspace owners retain only their explicit stored role; isPrimary is not a role.
  const isOwner = !isDemo && user.role === 'owner';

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
      'Manage property portfolio and team access',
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
    landlordNameEN: 'Property Owner',
    landlordNameAR: 'المالك / المؤجر',
    portfolioTitleEN: 'Real Estate Portfolio Management',
    portfolioTitleAR: 'محفظة إدارة العقارات',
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
      nameEN: 'Sample Residence — Unit 101',
      nameAR: 'وحدة سكنية نموذجية — 101',
      addressEN: '100 Sample Street, District 1',
      addressAR: '100 شارع نموذجي، الحي الأول',
      unitNumber: '101',
      floorNumber: 'الأول',
      usagePurposeAR: 'كسكن عائلي',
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
      tenantNationalityAR: 'نموذجي',
      tenantAddressAR: '100 شارع نموذجي، الحي الأول',
      inventoryItems: STANDARD_FURNISHED_INVENTORY_ITEMS.slice(0, 6)
    },
    {
      id: 'prop_pi_102',
      code: 'ZM-OFF2',
      nameEN: 'Sample Commercial Suite 202',
      nameAR: 'مكتب إداري نموذجي — 202',
      addressEN: '200 Example Avenue, Commercial District',
      addressAR: '200 شارع المثال، الحي التجاري',
      unitNumber: '202',
      floorNumber: 'الثاني',
      usagePurposeAR: 'كمقر إداري',
      unitType: 'Office',
      monthlyRent: 38500,
      defaultSecurityDeposit: 38500,
      currency: 'EGP',
      status: 'Occupied',
      tenantId: 'ten_demo_102',
      tenantName: 'Sample Tenant B',
      tenantPhone: '+000-000-0002',
      tenantEmail: 'tenant-b@demo.invalid',
      tenantNationalId: 'DEMO-ID-0002',
      tenantNationalityAR: 'نموذجي',
      tenantAddressAR: '200 شارع المثال، الحي التجاري',
      inventoryItems: []
    },
    {
      id: 'prop_pi_103',
      code: 'NC-V08',
      nameEN: 'Sample Villa Unit 08',
      nameAR: 'فيلا نموذجية 08',
      addressEN: '300 Sample Park Road, Sector 3',
      addressAR: '300 طريق الحديقة النموذجي، القطاع الثالث',
      unitNumber: '08',
      floorNumber: 'الأرضي والأول',
      usagePurposeAR: 'كسكن عائلي',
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

  const sampleTenants: TenantProfile[] = [
    {
      id: 'ten_demo_101',
      fullName: 'مستأجر نموذجي أ (Sample Tenant A)',
      nationalId: 'DEMO-ID-0001',
      idIssuePlace: 'منطقة نموذجية',
      nationalityAR: 'نموذجي',
      religionAR: '',
      addressAR: '100 شارع نموذجي، الحي الأول',
      phone: '+000-000-0001',
      email: 'tenant-a@demo.invalid',
      updatedAt: now
    },
    {
      id: 'ten_demo_102',
      fullName: 'شركة نموذجية ب (Sample Tenant B)',
      nationalId: 'DEMO-ID-0002',
      idIssuePlace: 'منطقة نموذجية',
      nationalityAR: 'نموذجي',
      religionAR: '',
      addressAR: '200 شارع المثال، الحي التجاري',
      phone: '+000-000-0002',
      email: 'tenant-b@demo.invalid',
      updatedAt: now
    }
  ];

  const today = now.slice(0, 10);
  const sampleReceipts: PropertyReceiptRecord[] = [
    {
      id: 'rcp_pi_001',
      receiptNumber: 'PI-DEMO-0001',
      propertyId: 'prop_pi_101',
      propertyNameEN: 'Sample Residence — Unit 101',
      propertyNameAR: 'وحدة سكنية نموذجية — 101',
      unitCode: 'NV-4B',
      tenantName: 'Sample Tenant A',
      tenantPhone: '+000-000-0001',
      tenantEmail: 'tenant-a@demo.invalid',
      paymentDate: today,
      billingPeriod: 'Sample Period 1',
      category: 'Monthly Rent',
      paymentMethod: 'Bank Transfer',
      baseRent: 24000,
      utilitiesAmount: 850,
      securityDepositAmount: 0,
      vatRate: 0,
      vatAmount: 0,
      totalAmount: 24850,
      currency: 'EGP',
      status: 'Paid',
      notesEN: 'Synthetic sample residential rent payment.',
      notesAR: 'دفعة إيجار سكنية نموذجية.',
      customFieldValues: {
        contractReference: 'LC-DEMO-001',
        bankReference: 'REF-DEMO-001'
      },
      dispatchHistory: [],
      createdAt: now,
      createdBy: 'System Initializer',
      updatedAt: now
    },
    {
      id: 'rcp_pi_002',
      receiptNumber: 'PI-DEMO-0002',
      propertyId: 'prop_pi_102',
      propertyNameEN: 'Sample Commercial Suite 202',
      propertyNameAR: 'مكتب إداري نموذجي — 202',
      unitCode: 'ZM-OFF2',
      tenantName: 'Sample Tenant B',
      tenantPhone: '+000-000-0002',
      tenantEmail: 'tenant-b@demo.invalid',
      paymentDate: today,
      billingPeriod: 'Sample Period 1',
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
      notesEN: 'Synthetic sample commercial lease payment including 14% VAT.',
      notesAR: 'دفعة إيجار مقر إداري نموذجي شاملاً الضريبة 14٪.',
      customFieldValues: {
        contractReference: 'LC-DEMO-002',
        bankReference: 'REF-DEMO-002'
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
      nameEN: 'Property Owner',
      nameAR: 'مالك العقار',
      nationalId: '',
      nationalityAR: '',
      religionAR: '',
      addressAR: '',
      instapayPhone: '',
      taxRegNo: 'TRN-000-000-000',
      contactPhone: '+000-000-0000',
      contactEmail: 'office@demo.invalid'
    },
    tenants: includeDemoSeed ? sampleTenants : [],
    properties: includeDemoSeed ? sampleProperties : [],
    receipts: includeDemoSeed ? sampleReceipts : [],
    template: createDefaultTemplate(),
    contractTemplate: createDefaultContractTemplate(),
    contracts: [],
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
    addressAR: unit.addressAR,
    unitNumber: unit.unitNumber || '',
    floorNumber: unit.floorNumber || '',
    usagePurposeAR: unit.usagePurposeAR || 'كسكن عائلي',
    unitType: unit.unitType,
    monthlyRent: unit.monthlyRent,
    defaultSecurityDeposit: unit.defaultSecurityDeposit ?? unit.monthlyRent,
    currency: unit.currency,
    status: unit.status,
    tenantId: unit.tenantId || '',
    tenantName: unit.tenantName,
    tenantPhone: unit.tenantPhone,
    tenantEmail: unit.tenantEmail,
    tenantNationalId: unit.tenantNationalId || '',
    tenantIdIssuePlace: unit.tenantIdIssuePlace || '',
    tenantNationalityAR: unit.tenantNationalityAR || '',
    tenantReligionAR: unit.tenantReligionAR || '',
    tenantAddressAR: unit.tenantAddressAR || '',
    inventoryItems: Array.isArray(unit.inventoryItems) ? unit.inventoryItems : []
  };
  if (idx >= 0) {
    vault.rentalProperties[idx] = { ...vault.rentalProperties[idx], ...record };
  } else {
    vault.rentalProperties.unshift(record);
  }
  vault.updatedAt = new Date().toISOString();
}

function mirrorContractToVault(db: any, vaultId: string, contract: LeaseContractRecord, removeOnly: boolean = false): void {
  const cleanVaultId = (vaultId || 'shared-main-vault').trim().toLowerCase();
  const vault = db.vaults?.[cleanVaultId];
  if (!vault) return;
  if (!Array.isArray(vault.rentalContracts)) vault.rentalContracts = [];
  const idx = vault.rentalContracts.findIndex((c: any) => String(c?.id) === contract.id);

  if (removeOnly) {
    if (idx >= 0) {
      vault.rentalContracts.splice(idx, 1);
      vault.updatedAt = new Date().toISOString();
    }
    return;
  }

  const mirrored = {
    id: contract.id,
    contractNumber: contract.contractNumber,
    propertyId: contract.propertyId,
    property: `${contract.unitSnapshot.unitNumber ? `شقة ${contract.unitSnapshot.unitNumber} - ` : ''}${contract.unitSnapshot.addressAR || contract.unitSnapshot.unitCode}`,
    tenantName: contract.tenantSnapshot.nameAR,
    phone: contract.tenantSnapshot.phone,
    email: contract.tenantSnapshot.email,
    startDate: contract.startDate,
    endDate: contract.endDate,
    rentAmount: contract.unitSnapshot.monthlyRent,
    deposit: contract.unitSnapshot.securityDeposit,
    frequency: 'Monthly',
    status: contract.status === 'Terminated' ? 'Terminated' : contract.status === 'Expired' ? 'Expired' : 'Active',
    source: 'property-suite'
  };
  if (idx >= 0) {
    vault.rentalContracts[idx] = { ...vault.rentalContracts[idx], ...mirrored };
  } else {
    vault.rentalContracts.unshift(mirrored);
  }
  vault.updatedAt = new Date().toISOString();
}

export function mirrorReceiptTransactionToVault(db: any, vaultId: string, receipt: PropertyReceiptRecord, removeOnly: boolean = false): void {
  const cleanVaultId = (vaultId || 'shared-main-vault').trim().toLowerCase();
  const vault = db.vaults?.[cleanVaultId];
  if (!vault) return;
  if (!Array.isArray(vault.transactions)) vault.transactions = [];

  const linkedTxId = `tx_${receipt.id}`;
  const isMatch = (t: any): boolean => {
    const tid = String(t?.id || '');
    return (
      tid === linkedTxId ||
      (Boolean(receipt.linkedTransactionId) && tid === receipt.linkedTransactionId) ||
      t?.sourceReceiptId === receipt.id ||
      t?.receiptId === receipt.id
    );
  };
  const existingIdx = vault.transactions.findIndex(isMatch);

  if (removeOnly || receipt.status !== 'Paid') {
    const prevLen = vault.transactions.length;
    const removedGroupIds = new Set<string>();
    const removedMainIds = new Set<string>();
    vault.transactions.forEach((t: any) => {
      if (isMatch(t)) {
        if (t?.id) removedMainIds.add(String(t.id));
        if (t?.rentalGroupId) removedGroupIds.add(String(t.rentalGroupId));
      }
    });
    if (receipt.rentalGroupId) removedGroupIds.add(String(receipt.rentalGroupId));
    vault.transactions = vault.transactions.filter((t: any) => {
      if (isMatch(t)) return false;
      if (removeOnly && t?.isRentalTax) {
        if (receipt.taxTransactionId && String(t?.id || '') === receipt.taxTransactionId) return false;
        if (t?.linkedMainTxnId && removedMainIds.has(String(t.linkedMainTxnId))) return false;
        if (t?.rentalGroupId && removedGroupIds.has(String(t.rentalGroupId))) return false;
        if (t?.sourceReceiptId === receipt.id || t?.receiptId === receipt.id) return false;
      }
      return true;
    });
    if (vault.transactions.length !== prevLen) {
      vault.updatedAt = new Date().toISOString();
    }
    return;
  }

  const tenantScope: 'same_workspace' | 'another_workspace' | 'external' =
    receipt.tenantScope === 'same_workspace' || receipt.tenantScope === 'another_workspace' || receipt.tenantScope === 'external'
      ? receipt.tenantScope
      : (receipt.sourceWorkspaceId ? 'another_workspace' : 'external');
  const resolvedAccountId = receipt.accountId || receipt.paymentMethodId || '';
  const resolvedAccountName = receipt.accountName || '';
  const resolvedPaymentMethod = receipt.paymentMethod || 'Bank Transfer';
  const txRecord: Record<string, any> = {
    id: linkedTxId,
    date: receipt.paymentDate,
    description: `${receipt.receiptNumber} — ${receipt.tenantName} (${receipt.unitCode})`,
    category: 'Rental Income',
    subcategory: receipt.category || 'Monthly Rent',
    icon: '🏠',
    type: 'income',
    status: 'confirmed',
    amount: receipt.totalAmount,
    currency: receipt.currency,
    accountId: resolvedAccountId,
    paymentMethodId: receipt.paymentMethodId || resolvedAccountId,
    paymentMethod: resolvedPaymentMethod,
    ...(resolvedAccountName ? { paymentAccount: resolvedAccountName, accountName: resolvedAccountName } : {}),
    tenantScope,
    incomingScope: tenantScope,
    ...(tenantScope === 'same_workspace' ? { isInternalTransfer: true, excludeFromIncomeTotals: true } : {}),
    ...(receipt.sourceWorkspaceId ? { sourceWorkspaceId: receipt.sourceWorkspaceId } : {}),
    ...(receipt.sourceWorkspaceName ? { sourceWorkspaceName: receipt.sourceWorkspaceName } : {}),
    ...(receipt.externalTenantRef ? { externalTenantRef: receipt.externalTenantRef } : {}),
    ...(receipt.baseRent !== undefined ? { baseRent: receipt.baseRent } : {}),
    ...(receipt.utilitiesAmount !== undefined ? { utilitiesAmount: receipt.utilitiesAmount } : {}),
    ...(receipt.securityDepositAmount !== undefined ? { securityDepositAmount: receipt.securityDepositAmount } : {}),
    ...(receipt.vatRate !== undefined ? { vatRate: receipt.vatRate } : {}),
    ...(receipt.vatAmount !== undefined ? { vatAmount: receipt.vatAmount, taxAmount: receipt.vatAmount } : {}),
    ...(receipt.taxPaidBy ? { taxPaidBy: receipt.taxPaidBy } : {}),
    ...(receipt.rentalGroupId ? { rentalGroupId: receipt.rentalGroupId } : {}),
    contractId: receipt.contractId || null,
    linkedTransactionId: linkedTxId,
    source: 'property-suite',
    receiptId: receipt.id,
    sourceReceiptId: receipt.sourceReceiptId || receipt.id,
    updatedAt: new Date().toISOString()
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
  const defaultTemplate = createDefaultTemplate();
  if (!Array.isArray(workspace.properties)) {
    workspace.properties = [];
    dirty = true;
  }
  if (!Array.isArray(workspace.receipts)) {
    workspace.receipts = [];
    dirty = true;
  }
  if (!workspace.template || typeof workspace.template !== 'object') {
    workspace.template = defaultTemplate;
    dirty = true;
  } else {
    if (!workspace.template.labels || typeof workspace.template.labels !== 'object' || Object.keys(workspace.template.labels).length === 0) {
      workspace.template.labels = { ...defaultTemplate.labels };
      dirty = true;
    } else {
      for (const [k, v] of Object.entries(defaultTemplate.labels)) {
        if (!workspace.template.labels[k]) {
          workspace.template.labels[k] = v;
          dirty = true;
        }
      }
    }
    if (!Array.isArray(workspace.template.customFields)) {
      workspace.template.customFields = defaultTemplate.customFields.map(cf => ({ ...cf }));
      dirty = true;
    }
  }
  if (!Array.isArray(workspace.tenants)) {
    workspace.tenants = isDemoWorkspace ? createDefaultWorkspace(cleanVaultId, true).tenants : [];
    dirty = true;
  }
  if (!workspace.contractTemplate) {
    workspace.contractTemplate = createDefaultContractTemplate();
    dirty = true;
  }
  if (!Array.isArray(workspace.contracts)) {
    workspace.contracts = [];
    dirty = true;
  }
  if (!workspace.landlord || typeof workspace.landlord !== 'object') {
    workspace.landlord = createDefaultWorkspace(cleanVaultId, isDemoWorkspace).landlord;
    dirty = true;
  }
  if (!workspace.landlord.nationalityAR) {
    workspace.landlord.nationalityAR = 'مصري الجنسية';
    dirty = true;
  }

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
    if ((workspace.tenants || []).length === 0) {
      workspace.tenants = seeded.tenants;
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

      const rawClientPropId = typeof body.id === 'string' ? body.id.trim() : '';
      const isValidClientPropId = /^prop_[a-zA-Z0-9_-]{4,64}$/.test(rawClientPropId);
      const propIdAlreadyExists = isValidClientPropId && workspace.properties.some(p => p.id === rawClientPropId);
      const resolvedPropId =
        isValidClientPropId && !propIdAlreadyExists
          ? rawClientPropId
          : 'prop_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');

      const unit: PropertyUnitRecord & { tenantIds?: string[] } = {
        id: resolvedPropId,
        code: sanitizeSafeText(body.code || `PI-${workspace.properties.length + 101}`, 24),
        nameEN,
        nameAR: sanitizeSafeText(body.nameAR || nameEN, 140),
        addressEN: sanitizeSafeText(body.addressEN, 220),
        addressAR: sanitizeSafeText(body.addressAR, 220),
        unitNumber: sanitizeSafeText(body.unitNumber || body.code || '', 30),
        floorNumber: sanitizeSafeText(body.floorNumber, 60),
        usagePurposeAR: sanitizeSafeText(body.usagePurposeAR || 'كسكن عائلي', 100),
        unitType: ['Residential', 'Commercial', 'Villa', 'Office'].includes(body.unitType) ? body.unitType : 'Residential',
        monthlyRent: sanitizeNumber(body.monthlyRent, 0),
        defaultSecurityDeposit: body.defaultSecurityDeposit !== undefined
          ? sanitizeNumber(body.defaultSecurityDeposit, 0)
          : sanitizeNumber(body.monthlyRent, 0),
        currency: ['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency) ? body.currency : 'EGP',
        status: ['Occupied', 'Vacant', 'Maintenance'].includes(body.status) ? body.status : 'Occupied',
        tenantId: sanitizeSafeText(body.tenantId, 60),
        ...(Array.isArray(body.tenantIds)
          ? { tenantIds: Array.from(new Set<string>(body.tenantIds.slice(0, 20).map((tid: unknown) => sanitizeSafeText(tid, 60)).filter(Boolean))) }
          : {}),
        tenantName: sanitizeSafeText(body.tenantName, 120),
        tenantPhone: sanitizeSafeText(body.tenantPhone, 40),
        tenantEmail: sanitizeSafeText(body.tenantEmail, 120),
        tenantNationalId: sanitizeSafeText(body.tenantNationalId, 30),
        tenantIdIssuePlace: sanitizeSafeText(body.tenantIdIssuePlace, 100),
        tenantNationalityAR: sanitizeSafeText(body.tenantNationalityAR || 'مصري الجنسية', 60),
        tenantReligionAR: sanitizeSafeText(body.tenantReligionAR, 60),
        tenantAddressAR: sanitizeSafeText(body.tenantAddressAR, 220),
        inventoryItems: Array.isArray(body.inventoryItems)
          ? body.inventoryItems.slice(0, 60).map((i: unknown) => sanitizeSafeText(i, 240)).filter(Boolean)
          : []
      };

      // Auto-register tenant National ID record if entered on unit
      if (unit.tenantName && unit.tenantNationalId) {
        if (!Array.isArray(workspace.tenants)) workspace.tenants = [];
        const existingTen = workspace.tenants.find(
          t => t.id === unit.tenantId || (unit.tenantNationalId && t.nationalId === unit.tenantNationalId)
        );
        if (existingTen) {
          unit.tenantId = existingTen.id;
        } else {
          const newTen: TenantProfile = {
            id: 'ten_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
            fullName: unit.tenantName,
            nationalId: unit.tenantNationalId,
            idIssuePlace: unit.tenantIdIssuePlace || '',
            nationalityAR: unit.tenantNationalityAR || 'مصري الجنسية',
            religionAR: unit.tenantReligionAR || '',
            addressAR: unit.tenantAddressAR || '',
            phone: unit.tenantPhone,
            email: unit.tenantEmail,
            updatedAt: new Date().toISOString()
          };
          workspace.tenants.unshift(newTen);
          unit.tenantId = newTen.id;
        }
      }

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
      if (body.unitNumber !== undefined) target.unitNumber = sanitizeSafeText(body.unitNumber, 30);
      if (body.floorNumber !== undefined) target.floorNumber = sanitizeSafeText(body.floorNumber, 60);
      if (body.usagePurposeAR !== undefined) target.usagePurposeAR = sanitizeSafeText(body.usagePurposeAR, 100);
      if (['Residential', 'Commercial', 'Villa', 'Office'].includes(body.unitType)) target.unitType = body.unitType;
      if (body.monthlyRent !== undefined) target.monthlyRent = sanitizeNumber(body.monthlyRent, 0);
      if (body.defaultSecurityDeposit !== undefined) target.defaultSecurityDeposit = sanitizeNumber(body.defaultSecurityDeposit, 0);
      if (['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency)) target.currency = body.currency;
      if (['Occupied', 'Vacant', 'Maintenance'].includes(body.status)) target.status = body.status;
      if (body.tenantId !== undefined) target.tenantId = sanitizeSafeText(body.tenantId, 60);
      if (body.tenantName !== undefined) target.tenantName = sanitizeSafeText(body.tenantName, 120);
      if (body.tenantPhone !== undefined) target.tenantPhone = sanitizeSafeText(body.tenantPhone, 40);
      if (body.tenantEmail !== undefined) target.tenantEmail = sanitizeSafeText(body.tenantEmail, 120);
      if (body.tenantNationalId !== undefined) target.tenantNationalId = sanitizeSafeText(body.tenantNationalId, 30);
      if (body.tenantIdIssuePlace !== undefined) target.tenantIdIssuePlace = sanitizeSafeText(body.tenantIdIssuePlace, 100);
      if (body.tenantNationalityAR !== undefined) target.tenantNationalityAR = sanitizeSafeText(body.tenantNationalityAR, 60);
      if (body.tenantReligionAR !== undefined) target.tenantReligionAR = sanitizeSafeText(body.tenantReligionAR, 60);
      if (body.tenantAddressAR !== undefined) target.tenantAddressAR = sanitizeSafeText(body.tenantAddressAR, 220);
      if (Array.isArray(body.inventoryItems)) {
        target.inventoryItems = body.inventoryItems.slice(0, 60).map((i: unknown) => sanitizeSafeText(i, 240)).filter(Boolean);
      }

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

      const rawClientId = typeof body.id === 'string' ? body.id.trim() : '';
      const isValidClientReceiptId = /^rcp_[a-zA-Z0-9_-]{4,64}$/.test(rawClientId);
      const idAlreadyExists = isValidClientReceiptId && workspace.receipts.some(r => r.id === rawClientId);
      const resolvedId = isValidClientReceiptId && !idAlreadyExists
        ? rawClientId
        : 'rcp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
      const linkedTransactionId = `tx_${resolvedId}`;

      const receiptTenantIds: string[] | undefined = Array.isArray(body.tenantIds)
        ? Array.from(new Set<string>(body.tenantIds.slice(0, 20).map((tid: unknown) => sanitizeSafeText(tid, 60)).filter(Boolean)))
        : undefined;
      const receiptCoTenants = Array.isArray(body.coTenants)
        ? body.coTenants
            .slice(0, 20)
            .filter((item: unknown) => Boolean(item && typeof item === 'object'))
            .map((item: any) => ({
              ...(sanitizeSafeText(item.id, 60) ? { id: sanitizeSafeText(item.id, 60) } : {}),
              fullName: sanitizeSafeText(item.fullName ?? item.nameAR, 140),
              ...(sanitizeSafeText(item.nationalId, 30) ? { nationalId: sanitizeSafeText(item.nationalId, 30) } : {}),
              ...(sanitizeSafeText(item.phone, 40) ? { phone: sanitizeSafeText(item.phone, 40) } : {}),
              ...(sanitizeSafeText(item.email, 120) ? { email: sanitizeSafeText(item.email, 120) } : {})
            }))
            .filter((item: any) => Boolean(item.fullName || item.nationalId || item.phone))
        : undefined;

      const receipt: PropertyReceiptRecord & { tenantIds?: string[]; coTenants?: any[] } = {
        id: resolvedId,
        receiptNumber: sanitizeSafeText(body.receiptNumber || `PI-${new Date().getFullYear()}-${seqNum}`, 40),
        propertyId: matchedProperty ? matchedProperty.id : sanitizeSafeText(body.propertyId || 'custom', 60),
        propertyNameEN: matchedProperty ? matchedProperty.nameEN : sanitizeSafeText(body.propertyNameEN || 'Custom Property', 140),
        propertyNameAR: matchedProperty ? matchedProperty.nameAR : sanitizeSafeText(body.propertyNameAR || body.propertyNameEN || 'وحدة عقارية', 140),
        unitCode: matchedProperty ? matchedProperty.code : sanitizeSafeText(body.unitCode || 'UNIT', 24),
        tenantName,
        tenantPhone: sanitizeSafeText(body.tenantPhone, 40),
        tenantEmail: sanitizeSafeText(body.tenantEmail, 120),
        ...(receiptTenantIds && receiptTenantIds.length > 0 ? { tenantIds: receiptTenantIds } : {}),
        ...(receiptCoTenants && receiptCoTenants.length > 0 ? { coTenants: receiptCoTenants } : {}),
        paymentDate: sanitizeSafeText(body.paymentDate || now.slice(0, 10), 20),
        billingPeriod: sanitizeSafeText(body.billingPeriod || now.slice(0, 7), 60),
        ...(sanitizeSafeText(body.coverageStart, 10) ? { coverageStart: sanitizeSafeText(body.coverageStart, 10) } : {}),
        ...(sanitizeSafeText(body.coverageEnd, 10) ? { coverageEnd: sanitizeSafeText(body.coverageEnd, 10) } : {}),
        ...(body.coverageMode === 'advance' || body.coverageMode === 'arrears' ? { coverageMode: body.coverageMode } : {}),
        ...(sanitizeSafeText(body.rentalTerm, 40) ? { rentalTerm: sanitizeSafeText(body.rentalTerm, 40) } : {}),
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
        accountId: body.accountId ? sanitizeSafeText(body.accountId, 60) : '',
        paymentMethodId: body.paymentMethodId ? sanitizeSafeText(body.paymentMethodId, 60) : (body.accountId ? sanitizeSafeText(body.accountId, 60) : ''),
        ...(body.accountName ? { accountName: sanitizeSafeText(body.accountName, 100) } : {}),
        ...(body.accountNameAR ? { accountNameAR: sanitizeSafeText(body.accountNameAR, 100) } : {}),
        tenantScope: (['same_workspace', 'another_workspace', 'external'].includes(String(body.tenantScope || body.incomingScope || '').toLowerCase())
          ? (String(body.tenantScope || body.incomingScope).toLowerCase() as 'same_workspace' | 'another_workspace' | 'external')
          : (sanitizeSafeText(body.sourceWorkspaceId, 80) ? 'another_workspace' : 'external')),
        ...(body.sourceWorkspaceId ? { sourceWorkspaceId: sanitizeSafeText(body.sourceWorkspaceId, 80) } : {}),
        ...(body.sourceWorkspaceName ? { sourceWorkspaceName: sanitizeSafeText(body.sourceWorkspaceName, 120) } : {}),
        ...(body.externalTenantRef ? { externalTenantRef: sanitizeSafeText(body.externalTenantRef, 120) } : {}),
        sourceReceiptId: resolvedId,
        ...(body.taxPaidBy ? { taxPaidBy: sanitizeSafeText(body.taxPaidBy, 24) } : {}),
        ...(body.taxTransactionId ? { taxTransactionId: sanitizeSafeText(body.taxTransactionId, 80) } : {}),
        ...(body.rentalGroupId ? { rentalGroupId: sanitizeSafeText(body.rentalGroupId, 80) } : {}),
        contractId: body.contractId ? sanitizeSafeText(body.contractId, 60) : null,
        linkedTransactionId,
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
          status: receipt.status,
          linkedTransactionId
        },
        saveDatabase,
        logAdminAction
      );

      res.status(201).json({ ok: true, receipt, linkedTransactionId, auditEvent });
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
      if (body.coverageStart !== undefined) existing.coverageStart = sanitizeSafeText(body.coverageStart, 10) || undefined;
      if (body.coverageEnd !== undefined) existing.coverageEnd = sanitizeSafeText(body.coverageEnd, 10) || undefined;
      if (body.coverageMode === 'advance' || body.coverageMode === 'arrears') existing.coverageMode = body.coverageMode;
      else if (body.coverageMode === null || body.coverageMode === '') delete existing.coverageMode;
      if (body.rentalTerm !== undefined) existing.rentalTerm = sanitizeSafeText(body.rentalTerm, 40) || undefined;
      if (['Monthly Rent', 'Security Deposit', 'Utilities Settlement', 'Maintenance Fee', 'Contract Renewal'].includes(body.category)) {
        existing.category = body.category;
      }
      if (['Bank Transfer', 'Instapay', 'Cash', 'Cheque', 'Card'].includes(body.paymentMethod)) {
        existing.paymentMethod = body.paymentMethod;
      }
      if (['EGP', 'USD', 'SAR', 'EUR'].includes(body.currency)) existing.currency = body.currency;
      if (['Paid', 'Pending', 'Overdue', 'Refunded'].includes(body.status)) existing.status = body.status;
      if (body.accountId !== undefined) {
        existing.accountId = sanitizeSafeText(body.accountId, 60);
        if (body.paymentMethodId === undefined) existing.paymentMethodId = existing.accountId;
      }
      if (body.paymentMethodId !== undefined) existing.paymentMethodId = sanitizeSafeText(body.paymentMethodId, 60);
      if (body.accountName !== undefined) existing.accountName = sanitizeSafeText(body.accountName, 100) || undefined;
      if (body.accountNameAR !== undefined) existing.accountNameAR = sanitizeSafeText(body.accountNameAR, 100) || undefined;
      if (body.tenantScope !== undefined || body.incomingScope !== undefined) {
        const nextScope = String(body.tenantScope ?? body.incomingScope ?? '').toLowerCase();
        if (nextScope === 'same_workspace' || nextScope === 'another_workspace' || nextScope === 'external') {
          existing.tenantScope = nextScope;
        }
      }
      if (body.sourceWorkspaceId !== undefined) existing.sourceWorkspaceId = sanitizeSafeText(body.sourceWorkspaceId, 80) || undefined;
      if (body.sourceWorkspaceName !== undefined) existing.sourceWorkspaceName = sanitizeSafeText(body.sourceWorkspaceName, 120) || undefined;
      if (body.externalTenantRef !== undefined) existing.externalTenantRef = sanitizeSafeText(body.externalTenantRef, 120) || undefined;
      if (body.taxPaidBy !== undefined) existing.taxPaidBy = sanitizeSafeText(body.taxPaidBy, 24) || undefined;
      if (body.taxTransactionId !== undefined) existing.taxTransactionId = sanitizeSafeText(body.taxTransactionId, 80) || undefined;
      if (body.rentalGroupId !== undefined) existing.rentalGroupId = sanitizeSafeText(body.rentalGroupId, 80) || undefined;
      if (!existing.sourceReceiptId) existing.sourceReceiptId = existing.id;
      if (body.notesEN !== undefined) existing.notesEN = sanitizeSafeText(body.notesEN, 500);
      if (body.notesAR !== undefined) existing.notesAR = sanitizeSafeText(body.notesAR, 500);
      if (Array.isArray(body.tenantIds)) {
        (existing as any).tenantIds = Array.from(
          new Set<string>(body.tenantIds.slice(0, 20).map((tid: unknown) => sanitizeSafeText(tid, 60)).filter(Boolean))
        );
      }
      if (Array.isArray(body.coTenants)) {
        (existing as any).coTenants = body.coTenants
          .slice(0, 20)
          .filter((item: unknown) => Boolean(item && typeof item === 'object'))
          .map((item: any) => ({
            ...(sanitizeSafeText(item.id, 60) ? { id: sanitizeSafeText(item.id, 60) } : {}),
            fullName: sanitizeSafeText(item.fullName ?? item.nameAR, 140),
            ...(sanitizeSafeText(item.nationalId, 30) ? { nationalId: sanitizeSafeText(item.nationalId, 30) } : {}),
            ...(sanitizeSafeText(item.phone, 40) ? { phone: sanitizeSafeText(item.phone, 40) } : {}),
            ...(sanitizeSafeText(item.email, 120) ? { email: sanitizeSafeText(item.email, 120) } : {})
          }))
          .filter((item: any) => Boolean(item.fullName || item.nationalId || item.phone));
      }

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
              'You are a bilingual (English and Arabic) property management financial assistant for the Landlord. ' +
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
              'You draft formal property rental receipt notes in English and Egyptian/Modern Standard Arabic for the Landlord. ' +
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
        contents: `Summarize collection performance and action items for the Landlord:\n${JSON.stringify(summaryStats)}`,
        config: {
          systemInstruction:
            'You are a concise real-estate CFO advisor for the Landlord. Provide a sharp 3-bullet executive financial brief ' +
            '(total collection insight, overdue/pending watch, occupancy optimization) in under 90 words total.'
        }
      });

      return res.json({ ok: true, mode: 'portfolio_brief', brief: (briefResponse.text || '').trim() });
    } catch (err: any) {
      console.error('[Gemini Receipt Assist Error]', err?.message || err);
      res.status(500).json({ ok: false, error: 'AI assistant request failed. Please try again.' });
    }
  });

  // 11. Landlord Legal & National ID Profile
  app.put('/api/property-suite/landlord', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;
      const rbac = resolveUserRbac(user);
      if (
        !rbac.privileges.includes('template:customize') &&
        !rbac.privileges.includes('receipt:edit_data') &&
        !rbac.privileges.includes('admin:manage_roles')
      ) {
        return res.status(403).json({
          ok: false,
          error: 'Privilege Forbidden: Updating landlord profile requires template or edit privileges.'
        });
      }

      const workspace = getOrCreateWorkspace(db, user.vaultId || 'shared-main-vault', saveDatabase, Boolean(user.isDemo));
      const body = req.body || {};
      const nextNationalId = sanitizeSafeText(body.nationalId ?? workspace.landlord.nationalId, 30);
      workspace.landlord = {
        ...workspace.landlord,
        nameEN: sanitizeSafeText(body.nameEN ?? workspace.landlord.nameEN, 120) || workspace.landlord.nameEN,
        nameAR: sanitizeSafeText(body.nameAR ?? workspace.landlord.nameAR, 140) || workspace.landlord.nameAR,
        nationalId: nextNationalId,
        nationalityAR: sanitizeSafeText(body.nationalityAR ?? workspace.landlord.nationalityAR ?? 'مصري الجنسية', 60),
        religionAR: sanitizeSafeText(body.religionAR ?? workspace.landlord.religionAR, 60),
        addressAR: sanitizeSafeText(body.addressAR ?? workspace.landlord.addressAR, 240),
        instapayPhone: sanitizeSafeText(body.instapayPhone ?? workspace.landlord.instapayPhone, 40),
        taxRegNo: sanitizeSafeText(body.taxRegNo ?? workspace.landlord.taxRegNo, 80),
        contactPhone: sanitizeSafeText(body.contactPhone ?? workspace.landlord.contactPhone, 40),
        contactEmail: sanitizeSafeText(body.contactEmail ?? workspace.landlord.contactEmail, 120),
        status: nextNationalId ? 'active' : 'pending'
      };
      workspace.updatedAt = new Date().toISOString();
      saveDatabase(db);
      res.json({ ok: true, landlord: workspace.landlord });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to save landlord National ID profile.' });
    }
  });

  // 12. Registered Tenants & National ID Directory
  app.post('/api/property-suite/tenants', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;
      const rbac = resolveUserRbac(user);
      if (!rbac.privileges.includes('receipt:create') && !rbac.privileges.includes('receipt:edit_data')) {
        return res.status(403).json({
          ok: false,
          error: 'Privilege Forbidden: Registering tenants requires receipt:create or receipt:edit_data.'
        });
      }

      const workspace = getOrCreateWorkspace(db, user.vaultId || 'shared-main-vault', saveDatabase, Boolean(user.isDemo));
      if (!Array.isArray(workspace.tenants)) workspace.tenants = [];
      const body = req.body || {};
      const fullName = sanitizeSafeText(body.fullName, 140);
      if (!fullName) {
        return res.status(400).json({ ok: false, error: 'Tenant full name is required.' });
      }
      const requestedId = sanitizeSafeText(body.id, 60);
      const validRequestedId =
        /^ten_[a-zA-Z0-9_-]{4,56}$/.test(requestedId) && !workspace.tenants.some(t => t.id === requestedId)
          ? requestedId
          : 'ten_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
      const cleanNationalId = sanitizeSafeText(body.nationalId, 30);
      const tenant: TenantProfile = {
        id: validRequestedId,
        fullName,
        nationalId: cleanNationalId,
        idIssuePlace: sanitizeSafeText(body.idIssuePlace, 100),
        nationalityAR: sanitizeSafeText(body.nationalityAR || 'مصري الجنسية', 60),
        religionAR: sanitizeSafeText(body.religionAR, 60),
        addressAR: sanitizeSafeText(body.addressAR, 240),
        phone: sanitizeSafeText(body.phone, 40),
        email: sanitizeSafeText(body.email, 120),
        status: fullName && cleanNationalId ? 'active' : 'pending',
        updatedAt: new Date().toISOString()
      };
      workspace.tenants.unshift(tenant);
      workspace.updatedAt = tenant.updatedAt;
      saveDatabase(db);
      res.status(201).json({ ok: true, tenant });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to register tenant profile.' });
    }
  });

  app.put('/api/property-suite/tenants/:id', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;
      const rbac = resolveUserRbac(user);
      if (!rbac.privileges.includes('receipt:create') && !rbac.privileges.includes('receipt:edit_data')) {
        return res.status(403).json({
          ok: false,
          error: 'Privilege Forbidden: Updating tenants requires receipt:create or receipt:edit_data.'
        });
      }

      const workspace = getOrCreateWorkspace(db, user.vaultId || 'shared-main-vault', saveDatabase, Boolean(user.isDemo));
      const target = (workspace.tenants || []).find(t => t.id === req.params.id);
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Tenant profile not found.' });
      }
      const body = req.body || {};
      if (body.fullName !== undefined && sanitizeSafeText(body.fullName, 140)) target.fullName = sanitizeSafeText(body.fullName, 140);
      if (body.nationalId !== undefined) target.nationalId = sanitizeSafeText(body.nationalId, 30);
      if (body.idIssuePlace !== undefined) target.idIssuePlace = sanitizeSafeText(body.idIssuePlace, 100);
      if (body.nationalityAR !== undefined) target.nationalityAR = sanitizeSafeText(body.nationalityAR, 60);
      if (body.religionAR !== undefined) target.religionAR = sanitizeSafeText(body.religionAR, 60);
      if (body.addressAR !== undefined) target.addressAR = sanitizeSafeText(body.addressAR, 240);
      if (body.phone !== undefined) target.phone = sanitizeSafeText(body.phone, 40);
      if (body.email !== undefined) target.email = sanitizeSafeText(body.email, 120);
      target.status = target.fullName && target.nationalId ? 'active' : 'pending';
      target.updatedAt = new Date().toISOString();
      workspace.updatedAt = target.updatedAt;
      saveDatabase(db);
      res.json({ ok: true, tenant: target });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update tenant profile.' });
    }
  });

  app.delete('/api/property-suite/tenants/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;
      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const before = (workspace.tenants || []).length;
      workspace.tenants = (workspace.tenants || []).filter(t => t.id !== req.params.id);
      if (workspace.tenants.length === before) {
        return res.status(404).json({ ok: false, error: 'Tenant profile not found.' });
      }
      workspace.updatedAt = new Date().toISOString();
      saveDatabase(db);
      res.json({ ok: true, deletedId: req.params.id });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to delete tenant profile.' });
    }
  });

  // 13. Editable Lease Contract Terms & Conditions Template
  app.put('/api/property-suite/contract-template', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'template:customize');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const prevTemplate = workspace.contractTemplate || createDefaultContractTemplate();
      const body = req.body || {};

      const clauses: ContractClauseItem[] = Array.isArray(body.clauses) && body.clauses.length > 0
        ? body.clauses.slice(0, 40).map((c: any, idx: number) => ({
            id: sanitizeSafeText(c?.id || `clause_${idx + 1}`, 60),
            order: idx + 1,
            titleAR: sanitizeSafeText(c?.titleAR || `البند ${idx + 1}`, 120),
            titleEN: sanitizeSafeText(c?.titleEN || `Clause ${idx + 1}`, 120),
            bodyAR: sanitizeSafeText(c?.bodyAR, 4000),
            enabled: c?.enabled !== false
          }))
        : prevTemplate.clauses;

      const nextTemplate: LeaseContractTemplate = {
        headerTitleAR: sanitizeSafeText(body.headerTitleAR || prevTemplate.headerTitleAR, 140),
        headerSubtitleAR: sanitizeSafeText(body.headerSubtitleAR ?? prevTemplate.headerSubtitleAR, 160),
        legalNoticeAR: sanitizeSafeText(body.legalNoticeAR ?? prevTemplate.legalNoticeAR, 160),
        lawReferenceAR: sanitizeSafeText(body.lawReferenceAR ?? prevTemplate.lawReferenceAR, 200),
        defaultNotaryOffice: sanitizeSafeText(body.defaultNotaryOffice ?? prevTemplate.defaultNotaryOffice, 140),
        defaultNotaryOfficial: sanitizeSafeText(body.defaultNotaryOfficial ?? prevTemplate.defaultNotaryOfficial, 140),
        preambleAR: sanitizeSafeText(body.preambleAR ?? prevTemplate.preambleAR, 400),
        terminationNoticePeriod: sanitizeSafeText(body.terminationNoticePeriod || prevTemplate.terminationNoticePeriod, 80),
        lateGracePeriod: sanitizeSafeText(body.lateGracePeriod || prevTemplate.lateGracePeriod, 80),
        clauses,
        updatedAt: new Date().toISOString()
      };

      workspace.contractTemplate = nextTemplate;
      workspace.updatedAt = nextTemplate.updatedAt;

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'CONTRACT_TEMPLATE_UPDATED',
        `contract_template_${workspace.vaultId}`,
        {
          clausesCount: prevTemplate.clauses.length,
          headerSubtitleAR: prevTemplate.headerSubtitleAR
        },
        {
          clausesCount: nextTemplate.clauses.length,
          headerSubtitleAR: nextTemplate.headerSubtitleAR
        },
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, contractTemplate: nextTemplate, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update contract terms & conditions.' });
    }
  });

  // 14. Auto-Filled Lease Contracts CRUD
  app.post('/api/property-suite/contracts', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:create');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      if (!Array.isArray(workspace.contracts)) workspace.contracts = [];
      const tpl = workspace.contractTemplate || createDefaultContractTemplate();
      const body = req.body || {};

      const property = workspace.properties.find(p => p.id === body.propertyId);
      const rawBodyTenantIds: string[] = Array.isArray(body.tenantIds)
        ? Array.from(new Set(body.tenantIds.slice(0, 20).map((tid: unknown) => sanitizeSafeText(tid, 60)).filter(Boolean)))
        : [];
      const fallbackSingleId = sanitizeSafeText(body.tenantId || property?.tenantId || '', 60);
      const resolvedTenantIds =
        rawBodyTenantIds.length > 0 ? rawBodyTenantIds : fallbackSingleId ? [fallbackSingleId] : [];
      const primaryTenantId = resolvedTenantIds[0] || '';
      const tenant = (workspace.tenants || []).find(t => t.id === primaryTenantId);

      const today = new Date().toISOString().slice(0, 10);
      const contractDate = sanitizeSafeText(body.contractDate || today, 20);
      const startDate = sanitizeSafeText(body.startDate || contractDate, 20);
      const defaultEnd = new Date(`${startDate}T12:00:00`);
      defaultEnd.setFullYear(defaultEnd.getFullYear() + 1);
      defaultEnd.setDate(defaultEnd.getDate() - 1);
      const endDate = sanitizeSafeText(body.endDate || defaultEnd.toISOString().slice(0, 10), 20);

      const monthlyRent = sanitizeNumber(
        body.unitSnapshot?.monthlyRent ?? body.monthlyRent ?? property?.monthlyRent ?? 0,
        0
      );
      const securityDeposit = sanitizeNumber(
        body.unitSnapshot?.securityDeposit ?? body.securityDeposit ?? property?.defaultSecurityDeposit ?? monthlyRent,
        0
      );
      const currency = (['EGP', 'USD', 'SAR', 'EUR'].includes(body.unitSnapshot?.currency || property?.currency)
        ? (body.unitSnapshot?.currency || property?.currency)
        : 'EGP') as LeaseContractRecord['unitSnapshot']['currency'];
      const currencyWord = currency === 'USD' ? 'دولار' : currency === 'SAR' ? 'ريال' : currency === 'EUR' ? 'يورو' : 'جنيه';

      const landlordSnap = {
        nameAR: sanitizeSafeText(body.landlordSnapshot?.nameAR || workspace.landlord.nameAR || workspace.landlord.nameEN, 140),
        nationalityAR: sanitizeSafeText(body.landlordSnapshot?.nationalityAR || workspace.landlord.nationalityAR || 'مصري الجنسية', 60),
        religionAR: sanitizeSafeText(body.landlordSnapshot?.religionAR ?? workspace.landlord.religionAR, 60),
        addressAR: sanitizeSafeText(body.landlordSnapshot?.addressAR ?? workspace.landlord.addressAR, 240),
        nationalId: sanitizeSafeText(body.landlordSnapshot?.nationalId ?? workspace.landlord.nationalId, 30),
        phone: sanitizeSafeText(body.landlordSnapshot?.phone ?? workspace.landlord.contactPhone, 40),
        instapayPhone: sanitizeSafeText(
          body.landlordSnapshot?.instapayPhone ?? workspace.landlord.instapayPhone ?? workspace.landlord.contactPhone,
          40
        )
      };

      const sanitizeTenantSnapshotItem = (rawItem: any, matchedProfile?: TenantProfile, fallbackIdxId?: string) => ({
        ...(sanitizeSafeText(rawItem?.id || matchedProfile?.id || fallbackIdxId, 60)
          ? { id: sanitizeSafeText(rawItem?.id || matchedProfile?.id || fallbackIdxId, 60) }
          : {}),
        nameAR: sanitizeSafeText(rawItem?.nameAR || rawItem?.fullName || matchedProfile?.fullName || '', 140),
        nationalityAR: sanitizeSafeText(
          rawItem?.nationalityAR || matchedProfile?.nationalityAR || 'مصري الجنسية',
          60
        ),
        religionAR: sanitizeSafeText(rawItem?.religionAR ?? matchedProfile?.religionAR ?? '', 60),
        addressAR: sanitizeSafeText(rawItem?.addressAR || matchedProfile?.addressAR || '', 240),
        nationalId: sanitizeSafeText(rawItem?.nationalId || matchedProfile?.nationalId || '', 30),
        idIssuePlace: sanitizeSafeText(rawItem?.idIssuePlace ?? matchedProfile?.idIssuePlace ?? '', 100),
        phone: sanitizeSafeText(rawItem?.phone || matchedProfile?.phone || '', 40),
        email: sanitizeSafeText(rawItem?.email || matchedProfile?.email || '', 120)
      });

      const incomingSnapshots = Array.isArray(body.tenantSnapshots)
        ? body.tenantSnapshots
            .slice(0, 20)
            .filter((s: unknown) => Boolean(s && typeof s === 'object'))
            .map((s: any, idx: number) => {
              const matched = (workspace.tenants || []).find(t => t.id === (s.id || resolvedTenantIds[idx]));
              return sanitizeTenantSnapshotItem(s, matched, resolvedTenantIds[idx]);
            })
            .filter((s: any) => Boolean(s.nameAR || s.nationalId || s.phone))
        : resolvedTenantIds
            .map(tid => {
              const matched = (workspace.tenants || []).find(t => t.id === tid);
              return matched ? sanitizeTenantSnapshotItem({}, matched, tid) : null;
            })
            .filter((s): s is NonNullable<typeof s> => Boolean(s && s.nameAR));

      const tenantSnap = {
        ...(primaryTenantId ? { id: primaryTenantId } : {}),
        nameAR: sanitizeSafeText(
          body.tenantSnapshot?.nameAR || incomingSnapshots[0]?.nameAR || tenant?.fullName || property?.tenantName || '',
          140
        ),
        nationalityAR: sanitizeSafeText(
          body.tenantSnapshot?.nationalityAR || incomingSnapshots[0]?.nationalityAR || tenant?.nationalityAR || property?.tenantNationalityAR || 'مصري الجنسية',
          60
        ),
        religionAR: sanitizeSafeText(
          body.tenantSnapshot?.religionAR ?? incomingSnapshots[0]?.religionAR ?? tenant?.religionAR ?? property?.tenantReligionAR ?? '',
          60
        ),
        addressAR: sanitizeSafeText(
          body.tenantSnapshot?.addressAR || incomingSnapshots[0]?.addressAR || tenant?.addressAR || property?.tenantAddressAR || '',
          240
        ),
        nationalId: sanitizeSafeText(
          body.tenantSnapshot?.nationalId || incomingSnapshots[0]?.nationalId || tenant?.nationalId || property?.tenantNationalId || '',
          30
        ),
        idIssuePlace: sanitizeSafeText(
          body.tenantSnapshot?.idIssuePlace ?? incomingSnapshots[0]?.idIssuePlace ?? tenant?.idIssuePlace ?? property?.tenantIdIssuePlace ?? '',
          100
        ),
        phone: sanitizeSafeText(
          body.tenantSnapshot?.phone || incomingSnapshots[0]?.phone || tenant?.phone || property?.tenantPhone || '',
          40
        ),
        email: sanitizeSafeText(
          body.tenantSnapshot?.email || incomingSnapshots[0]?.email || tenant?.email || property?.tenantEmail || '',
          120
        )
      };

      const tenantSnapshots = incomingSnapshots.length > 0 ? incomingSnapshots : [tenantSnap];
      if (tenantSnapshots.length > 0 && tenantSnap.nameAR) {
        tenantSnapshots[0] = { ...tenantSnapshots[0], ...tenantSnap };
      }

      if (!tenantSnap.nameAR) {
        return res.status(400).json({ ok: false, error: 'Tenant full name is required to create a lease contract.' });
      }

      const unitSnap = {
        unitCode: sanitizeSafeText(body.unitSnapshot?.unitCode || property?.code || 'UNIT', 30),
        unitNumber: sanitizeSafeText(body.unitSnapshot?.unitNumber || property?.unitNumber || property?.code || '', 30),
        floorNumber: sanitizeSafeText(body.unitSnapshot?.floorNumber || property?.floorNumber || 'الأول', 60),
        addressAR: sanitizeSafeText(body.unitSnapshot?.addressAR || property?.addressAR || property?.addressEN || '', 240),
        usagePurposeAR: sanitizeSafeText(body.unitSnapshot?.usagePurposeAR || property?.usagePurposeAR || 'كسكن عائلي', 100),
        monthlyRent,
        monthlyRentWords: sanitizeSafeText(
          body.unitSnapshot?.monthlyRentWords || numberToArabicWords(monthlyRent, currencyWord),
          160
        ),
        securityDeposit,
        securityDepositWords: sanitizeSafeText(
          body.unitSnapshot?.securityDepositWords || numberToArabicWords(securityDeposit, currencyWord),
          160
        ),
        currency
      };

      const clauses: ContractClauseItem[] = Array.isArray(body.clauses) && body.clauses.length > 0
        ? body.clauses.slice(0, 40).map((c: any, idx: number) => ({
            id: sanitizeSafeText(c?.id || `clause_${idx + 1}`, 60),
            order: idx + 1,
            titleAR: sanitizeSafeText(c?.titleAR || `البند ${idx + 1}`, 120),
            titleEN: sanitizeSafeText(c?.titleEN || `Clause ${idx + 1}`, 120),
            bodyAR: sanitizeSafeText(c?.bodyAR, 4000),
            enabled: c?.enabled !== false
          }))
        : JSON.parse(JSON.stringify(tpl.clauses));

      const inventoryItems: string[] = Array.isArray(body.inventoryItems)
        ? body.inventoryItems.slice(0, 60).map((i: unknown) => sanitizeSafeText(i, 240)).filter(Boolean)
        : Array.isArray(property?.inventoryItems)
        ? [...property.inventoryItems]
        : [];

      const now = new Date().toISOString();
      const seq = String(workspace.contracts.length + 1).padStart(4, '0');
      const contract: LeaseContractRecord = {
        id: 'ctr_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        contractNumber: sanitizeSafeText(body.contractNumber || `LC-${new Date().getFullYear()}-${seq}`, 40),
        propertyId: property?.id || sanitizeSafeText(body.propertyId || '', 60),
        tenantId: primaryTenantId,
        tenantIds: resolvedTenantIds,
        status: ['Draft', 'Active', 'Expired', 'Terminated'].includes(body.status) ? body.status : 'Active',
        contractDay: sanitizeSafeText(body.contractDay || getArabicWeekday(contractDate), 30),
        contractDate,
        contractTime: sanitizeSafeText(body.contractTime, 30),
        notaryOffice: sanitizeSafeText(body.notaryOffice ?? tpl.defaultNotaryOffice, 140),
        notaryOfficial: sanitizeSafeText(body.notaryOfficial ?? tpl.defaultNotaryOfficial, 140),
        headerTitleAR: sanitizeSafeText(body.headerTitleAR || tpl.headerTitleAR, 140),
        headerSubtitleAR: sanitizeSafeText(body.headerSubtitleAR ?? tpl.headerSubtitleAR, 160),
        legalNoticeAR: sanitizeSafeText(body.legalNoticeAR ?? tpl.legalNoticeAR, 160),
        lawReferenceAR: sanitizeSafeText(body.lawReferenceAR ?? tpl.lawReferenceAR, 200),
        preambleAR: sanitizeSafeText(body.preambleAR || tpl.preambleAR, 400),
        landlordSnapshot: landlordSnap,
        tenantSnapshot: tenantSnap,
        tenantSnapshots,
        unitSnapshot: unitSnap,
        startDate,
        endDate,
        leaseDuration: sanitizeSafeText(body.leaseDuration || computeLeaseDurationAR(startDate, endDate), 80),
        terminationNoticePeriod: sanitizeSafeText(body.terminationNoticePeriod || tpl.terminationNoticePeriod, 80),
        lateGracePeriod: sanitizeSafeText(body.lateGracePeriod || tpl.lateGracePeriod, 80),
        inventoryItems,
        clauses,
        createdAt: now,
        createdBy: String(ctx.user.name || ctx.user.email),
        updatedAt: now
      };

      workspace.contracts.unshift(contract);
      workspace.updatedAt = now;
      mirrorContractToVault(db, ctx.user.vaultId || 'shared-main-vault', contract, false);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'CONTRACT_CREATED',
        contract.id,
        null,
        {
          contractNumber: contract.contractNumber,
          unitCode: contract.unitSnapshot.unitCode,
          tenantName: contract.tenantSnapshot.nameAR,
          monthlyRent: contract.unitSnapshot.monthlyRent,
          startDate: contract.startDate,
          endDate: contract.endDate
        },
        saveDatabase,
        logAdminAction
      );

      res.status(201).json({ ok: true, contract, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to create lease contract.' });
    }
  });

  app.put('/api/property-suite/contracts/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const existing = (workspace.contracts || []).find(c => c.id === req.params.id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'Lease contract not found.' });
      }

      const beforeSnap = {
        status: existing.status,
        monthlyRent: existing.unitSnapshot.monthlyRent,
        startDate: existing.startDate,
        endDate: existing.endDate
      };

      const body = req.body || {};
      if (['Draft', 'Active', 'Expired', 'Terminated'].includes(body.status)) existing.status = body.status;
      if (body.contractDay !== undefined) existing.contractDay = sanitizeSafeText(body.contractDay, 30);
      if (body.contractDate !== undefined) existing.contractDate = sanitizeSafeText(body.contractDate, 20);
      if (body.contractTime !== undefined) existing.contractTime = sanitizeSafeText(body.contractTime, 30);
      if (body.notaryOffice !== undefined) existing.notaryOffice = sanitizeSafeText(body.notaryOffice, 140);
      if (body.notaryOfficial !== undefined) existing.notaryOfficial = sanitizeSafeText(body.notaryOfficial, 140);
      if (body.headerTitleAR !== undefined) existing.headerTitleAR = sanitizeSafeText(body.headerTitleAR, 140);
      if (body.headerSubtitleAR !== undefined) existing.headerSubtitleAR = sanitizeSafeText(body.headerSubtitleAR, 160);
      if (body.legalNoticeAR !== undefined) existing.legalNoticeAR = sanitizeSafeText(body.legalNoticeAR, 160);
      if (body.lawReferenceAR !== undefined) existing.lawReferenceAR = sanitizeSafeText(body.lawReferenceAR, 200);
      if (body.preambleAR !== undefined) existing.preambleAR = sanitizeSafeText(body.preambleAR, 400);
      if (body.startDate !== undefined) existing.startDate = sanitizeSafeText(body.startDate, 20);
      if (body.endDate !== undefined) existing.endDate = sanitizeSafeText(body.endDate, 20);
      if (body.leaseDuration !== undefined) existing.leaseDuration = sanitizeSafeText(body.leaseDuration, 80);
      if (body.terminationNoticePeriod !== undefined) existing.terminationNoticePeriod = sanitizeSafeText(body.terminationNoticePeriod, 80);
      if (body.lateGracePeriod !== undefined) existing.lateGracePeriod = sanitizeSafeText(body.lateGracePeriod, 80);

      if (body.landlordSnapshot && typeof body.landlordSnapshot === 'object') {
        existing.landlordSnapshot = {
          nameAR: sanitizeSafeText(body.landlordSnapshot.nameAR ?? existing.landlordSnapshot.nameAR, 140),
          nationalityAR: sanitizeSafeText(body.landlordSnapshot.nationalityAR ?? existing.landlordSnapshot.nationalityAR, 60),
          religionAR: sanitizeSafeText(body.landlordSnapshot.religionAR ?? existing.landlordSnapshot.religionAR, 60),
          addressAR: sanitizeSafeText(body.landlordSnapshot.addressAR ?? existing.landlordSnapshot.addressAR, 240),
          nationalId: sanitizeSafeText(body.landlordSnapshot.nationalId ?? existing.landlordSnapshot.nationalId, 30),
          phone: sanitizeSafeText(body.landlordSnapshot.phone ?? existing.landlordSnapshot.phone, 40),
          instapayPhone: sanitizeSafeText(body.landlordSnapshot.instapayPhone ?? existing.landlordSnapshot.instapayPhone, 40)
        };
      }

      if (Array.isArray(body.tenantIds)) {
        const cleanIds: string[] = Array.from(
          new Set<string>(body.tenantIds.slice(0, 20).map((tid: unknown) => sanitizeSafeText(tid, 60)).filter(Boolean))
        );
        existing.tenantIds = cleanIds;
        existing.tenantId = cleanIds[0] || '';
      } else if (body.tenantId !== undefined) {
        const cleanId = sanitizeSafeText(body.tenantId, 60);
        existing.tenantId = cleanId;
        existing.tenantIds = cleanId ? [cleanId] : [];
      }

      if (body.tenantSnapshot && typeof body.tenantSnapshot === 'object') {
        existing.tenantSnapshot = {
          ...(existing.tenantId ? { id: existing.tenantId } : {}),
          nameAR: sanitizeSafeText(body.tenantSnapshot.nameAR ?? existing.tenantSnapshot.nameAR, 140),
          nationalityAR: sanitizeSafeText(body.tenantSnapshot.nationalityAR ?? existing.tenantSnapshot.nationalityAR, 60),
          religionAR: sanitizeSafeText(body.tenantSnapshot.religionAR ?? existing.tenantSnapshot.religionAR, 60),
          addressAR: sanitizeSafeText(body.tenantSnapshot.addressAR ?? existing.tenantSnapshot.addressAR, 240),
          nationalId: sanitizeSafeText(body.tenantSnapshot.nationalId ?? existing.tenantSnapshot.nationalId, 30),
          idIssuePlace: sanitizeSafeText(body.tenantSnapshot.idIssuePlace ?? existing.tenantSnapshot.idIssuePlace, 100),
          phone: sanitizeSafeText(body.tenantSnapshot.phone ?? existing.tenantSnapshot.phone, 40),
          email: sanitizeSafeText(body.tenantSnapshot.email ?? existing.tenantSnapshot.email, 120)
        };
      }

      if (Array.isArray(body.tenantSnapshots)) {
        const cleanedSnaps = body.tenantSnapshots
          .slice(0, 20)
          .filter((s: unknown) => Boolean(s && typeof s === 'object'))
          .map((s: any, idx: number) => ({
            ...(sanitizeSafeText(s.id || existing.tenantIds?.[idx], 60)
              ? { id: sanitizeSafeText(s.id || existing.tenantIds?.[idx], 60) }
              : {}),
            nameAR: sanitizeSafeText(s.nameAR ?? s.fullName ?? '', 140),
            nationalityAR: sanitizeSafeText(s.nationalityAR || 'مصري الجنسية', 60),
            religionAR: sanitizeSafeText(s.religionAR ?? '', 60),
            addressAR: sanitizeSafeText(s.addressAR ?? '', 240),
            nationalId: sanitizeSafeText(s.nationalId ?? '', 30),
            idIssuePlace: sanitizeSafeText(s.idIssuePlace ?? '', 100),
            phone: sanitizeSafeText(s.phone ?? '', 40),
            email: sanitizeSafeText(s.email ?? '', 120)
          }))
          .filter((s: any) => Boolean(s.nameAR || s.nationalId || s.phone));
        if (cleanedSnaps.length > 0) {
          existing.tenantSnapshots = cleanedSnaps;
          if (!body.tenantSnapshot) {
            existing.tenantSnapshot = cleanedSnaps[0];
          }
        }
      }

      if (body.unitSnapshot && typeof body.unitSnapshot === 'object') {
        const nextRent = body.unitSnapshot.monthlyRent !== undefined
          ? sanitizeNumber(body.unitSnapshot.monthlyRent, 0)
          : existing.unitSnapshot.monthlyRent;
        const nextDeposit = body.unitSnapshot.securityDeposit !== undefined
          ? sanitizeNumber(body.unitSnapshot.securityDeposit, 0)
          : existing.unitSnapshot.securityDeposit;
        const nextCurr = ['EGP', 'USD', 'SAR', 'EUR'].includes(body.unitSnapshot.currency)
          ? body.unitSnapshot.currency
          : existing.unitSnapshot.currency;
        const currencyWord = nextCurr === 'USD' ? 'دولار' : nextCurr === 'SAR' ? 'ريال' : nextCurr === 'EUR' ? 'يورو' : 'جنيه';
        existing.unitSnapshot = {
          unitCode: sanitizeSafeText(body.unitSnapshot.unitCode ?? existing.unitSnapshot.unitCode, 30),
          unitNumber: sanitizeSafeText(body.unitSnapshot.unitNumber ?? existing.unitSnapshot.unitNumber, 30),
          floorNumber: sanitizeSafeText(body.unitSnapshot.floorNumber ?? existing.unitSnapshot.floorNumber, 60),
          addressAR: sanitizeSafeText(body.unitSnapshot.addressAR ?? existing.unitSnapshot.addressAR, 240),
          usagePurposeAR: sanitizeSafeText(body.unitSnapshot.usagePurposeAR ?? existing.unitSnapshot.usagePurposeAR, 100),
          monthlyRent: nextRent,
          monthlyRentWords: sanitizeSafeText(
            body.unitSnapshot.monthlyRentWords || numberToArabicWords(nextRent, currencyWord),
            160
          ),
          securityDeposit: nextDeposit,
          securityDepositWords: sanitizeSafeText(
            body.unitSnapshot.securityDepositWords || numberToArabicWords(nextDeposit, currencyWord),
            160
          ),
          currency: nextCurr
        };
      }

      if (Array.isArray(body.inventoryItems)) {
        existing.inventoryItems = body.inventoryItems.slice(0, 60).map((i: unknown) => sanitizeSafeText(i, 240)).filter(Boolean);
      }

      if (Array.isArray(body.clauses) && body.clauses.length > 0) {
        existing.clauses = body.clauses.slice(0, 40).map((c: any, idx: number) => ({
          id: sanitizeSafeText(c?.id || `clause_${idx + 1}`, 60),
          order: idx + 1,
          titleAR: sanitizeSafeText(c?.titleAR || `البند ${idx + 1}`, 120),
          titleEN: sanitizeSafeText(c?.titleEN || `Clause ${idx + 1}`, 120),
          bodyAR: sanitizeSafeText(c?.bodyAR, 4000),
          enabled: c?.enabled !== false
        }));
      }

      existing.updatedAt = new Date().toISOString();
      workspace.updatedAt = existing.updatedAt;
      mirrorContractToVault(db, ctx.user.vaultId || 'shared-main-vault', existing, false);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'CONTRACT_UPDATED',
        existing.id,
        beforeSnap,
        {
          status: existing.status,
          monthlyRent: existing.unitSnapshot.monthlyRent,
          startDate: existing.startDate,
          endDate: existing.endDate
        },
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, contract: existing, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to update lease contract.' });
    }
  });

  app.delete('/api/property-suite/contracts/:id', (req, res) => {
    try {
      const ctx = requirePrivilege(req, res, 'receipt:edit_data');
      if (!ctx) return;

      const workspace = getOrCreateWorkspace(db, ctx.user.vaultId || 'shared-main-vault', saveDatabase, Boolean(ctx.user.isDemo));
      const idx = (workspace.contracts || []).findIndex(c => c.id === req.params.id);
      if (idx === -1) {
        return res.status(404).json({ ok: false, error: 'Lease contract not found.' });
      }
      const [removed] = (workspace.contracts || []).splice(idx, 1);
      workspace.updatedAt = new Date().toISOString();
      mirrorContractToVault(db, ctx.user.vaultId || 'shared-main-vault', removed, true);

      const auditEvent = appendStandardAuditEvent(
        db,
        ctx.user,
        'CONTRACT_DELETED',
        removed.id,
        {
          contractNumber: removed.contractNumber,
          tenantName: removed.tenantSnapshot.nameAR,
          unitCode: removed.unitSnapshot.unitCode
        },
        null,
        saveDatabase,
        logAdminAction
      );

      res.json({ ok: true, deletedId: removed.id, auditEvent });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Failed to delete lease contract.' });
    }
  });
}
