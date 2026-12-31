export type PrivilegeKey =
  | 'receipt:create'
  | 'receipt:dispatch'
  | 'receipt:edit_data'
  | 'template:customize'
  | 'admin:manage_roles'
  | 'audit:view';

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

export type DispatchChannel = 'Print' | 'PDF' | 'WhatsApp' | 'Email';

export interface UserSession {
  id: string;
  name: string;
  email: string;
  role?: string;
  supabaseRole?: string;
  platformRole?: 'super_admin' | 'app_admin' | null;
  workspaceRole?: 'owner' | 'manager' | 'contributor' | 'member' | 'viewer' | null;
  workspaceName?: string | null;
  hasWorkspaceMembership?: boolean;
  isAppAdmin?: boolean;
  authProvider?: 'supabase' | 'local';
  subscription_tier?: string;
  tier?: string;
  vaultId?: string;
  organizationId?: string | null;
  isPrimary?: boolean;
  isMainAdmin?: boolean;
  isSuperAdmin?: boolean;
  isAdmin?: boolean;
  user_metadata?: Record<string, any>;
  isDemo?: boolean;
  roles: string[];
  responsibilities: string[];
  privileges: PrivilegeKey[];
}

export interface AuditEventPayload {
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

export interface TenantProfile {
  id: string;
  fullName: string;
  nationalId: string;
  idIssuePlace: string;
  nationalityAR: string;
  religionAR: string;
  addressAR: string;
  phone: string;
  email: string;
  status?: 'active' | 'pending';
  syncPending?: boolean;
  updatedAt: string;
}

export interface ContractTenantSnapshot {
  id?: string;
  nameAR: string;
  nationalityAR: string;
  religionAR: string;
  addressAR: string;
  nationalId: string;
  idIssuePlace: string;
  phone: string;
  email: string;
}

export interface ReceiptCoTenantRef {
  id?: string;
  fullName: string;
  nationalId?: string;
  phone?: string;
  email?: string;
}

export interface PropertyUnit {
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
  tenantIds?: string[];
  tenantName: string;
  tenantPhone: string;
  tenantEmail: string;
  tenantNationalId?: string;
  tenantIdIssuePlace?: string;
  tenantNationalityAR?: string;
  tenantReligionAR?: string;
  tenantAddressAR?: string;
  inventoryItems?: string[];
  syncPending?: boolean;
  updatedAt?: string;
}

export interface ReceiptCustomField {
  id: string;
  key: string;
  labelEN: string;
  labelAR: string;
  type: 'text' | 'number' | 'date';
  required: boolean;
  enabled: boolean;
}

export interface BilingualLabel {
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
  labels: Record<string, BilingualLabel>;
  customFields: ReceiptCustomField[];
  updatedAt: string;
}

export interface ContractClauseItem {
  id: string;
  order: number;
  titleAR: string;
  titleEN: string;
  bodyAR: string;
  enabled: boolean;
}

export interface LeaseContractTemplate {
  headerTitleAR: string;
  headerSubtitleAR: string;
  legalNoticeAR: string;
  lawReferenceAR: string;
  defaultNotaryOffice: string;
  defaultNotaryOfficial: string;
  preambleAR: string;
  terminationNoticePeriod: string;
  lateGracePeriod: string;
  clauses: ContractClauseItem[];
  updatedAt: string;
}

export interface LeaseContractRecord {
  id: string;
  contractNumber: string;
  propertyId: string;
  tenantId?: string;
  tenantIds?: string[];
  status: 'Draft' | 'Active' | 'Pending Renewal' | 'Expired' | 'Terminated';
  contractDay: string;
  contractDate: string;
  contractTime: string;
  notaryOffice: string;
  notaryOfficial: string;
  headerTitleAR: string;
  headerSubtitleAR: string;
  legalNoticeAR: string;
  lawReferenceAR: string;
  preambleAR: string;
  landlordSnapshot: {
    nameAR: string;
    nationalityAR: string;
    religionAR: string;
    addressAR: string;
    nationalId: string;
    phone: string;
    instapayPhone: string;
  };
  tenantSnapshot: ContractTenantSnapshot;
  tenantSnapshots?: ContractTenantSnapshot[];
  unitSnapshot: {
    unitCode: string;
    unitNumber: string;
    floorNumber: string;
    addressAR: string;
    usagePurposeAR: string;
    monthlyRent: number;
    monthlyRentWords: string;
    securityDeposit: number;
    securityDepositWords: string;
    currency: 'EGP' | 'USD' | 'SAR' | 'EUR';
  };
  startDate: string;
  endDate: string;
  leaseDuration: string;
  terminationNoticePeriod: string;
  lateGracePeriod: string;
  taxRate?: number;
  taxPaidBy?: 'landlord' | 'tenant';
  contractRole?: 'landlord' | 'tenant' | '';
  frequency?: 'Monthly' | 'Quarterly' | 'Semi-Annual' | 'Annual';
  billingMode?: 'advance' | 'arrears';
  nextPaymentDate?: string;
  alertDays?: number;
  documentLink?: string;
  notes?: string;
  renewalDecision?: '' | 'renewed' | 'non-renew';
  inventoryItems: string[];
  clauses: ContractClauseItem[];
  createdAt: string;
  createdBy: string;
  syncPending?: boolean;
  updatedAt: string;
}

export interface ReceiptDispatchRecord {
  id: string;
  channel: DispatchChannel;
  recipient: string;
  dispatchedAt: string;
  dispatchedBy: string;
  deliveryStatus: string;
}

export type TenantWorkspaceScope = 'same_workspace' | 'another_workspace' | 'external';

export interface PropertyReceipt {
  id: string;
  receiptNumber: string;
  propertyId: string;
  propertyNameEN: string;
  propertyNameAR: string;
  unitCode: string;
  tenantName: string;
  tenantNameEN?: string;
  tenantNameAR?: string;
  tenantPhone: string;
  tenantEmail: string;
  tenantIds?: string[];
  coTenants?: ReceiptCoTenantRef[];
  paymentDate: string;
  billingPeriod: string;
  coverageStart?: string;
  coverageEnd?: string;
  coverageMode?: 'advance' | 'arrears';
  rentalTerm?: 'Monthly' | 'Quarterly' | 'Semi-Annual' | 'Annual' | string;
  category: 'Monthly Rent' | 'Security Deposit' | 'Utilities Settlement' | 'Maintenance Fee' | 'Contract Renewal';
  paymentMethod: 'Bank Transfer' | 'Instapay' | 'Cash' | 'Cheque' | 'Card';
  paymentMethodId?: string;
  accountId?: string;
  accountName?: string;
  accountNameAR?: string;
  tenantScope?: TenantWorkspaceScope;
  sourceWorkspaceId?: string;
  sourceWorkspaceName?: string;
  externalTenantRef?: string;
  sourceReceiptId?: string;
  linkedTransactionId?: string;
  contractId?: string;
  taxPaidBy?: 'landlord' | 'tenant' | string;
  taxTransactionId?: string;
  rentalGroupId?: string;
  bilingual?: boolean;
  languages?: string[];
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
  rentalRole?: 'landlord' | 'tenant';
  localizedPayloads?: {
    en: Record<string, unknown>;
    ar: Record<string, unknown>;
  };
  payloadEN?: Record<string, unknown>;
  payloadAR?: Record<string, unknown>;
  customFieldValues: Record<string, string>;
  dispatchHistory: ReceiptDispatchRecord[];
  createdAt: string;
  createdBy: string;
  syncPending?: boolean;
  updatedAt: string;
}

export interface LandlordProfile {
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
  syncPending?: boolean;
}

export interface PropertyWorkspace {
  vaultId: string;
  landlord: LandlordProfile;
  tenants?: TenantProfile[];
  properties: PropertyUnit[];
  receipts: PropertyReceipt[];
  template: ReceiptTemplateConfig;
  contractTemplate?: LeaseContractTemplate;
  contracts?: LeaseContractRecord[];
  updatedAt: string;
}

export interface RbacDirectoryUser {
  id: string;
  name: string;
  email: string;
  baseRole: string;
  role?: string;
  supabaseRole?: string;
  subscription_tier?: string;
  tier?: string;
  status: 'active' | 'suspended';
  isPrimary?: boolean;
  isMainAdmin?: boolean;
  isSuperAdmin?: boolean;
  isAdmin?: boolean;
  roles: string[];
  responsibilities: string[];
  privileges: PrivilegeKey[];
  lastLogin?: string;
}
