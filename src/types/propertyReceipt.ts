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
  | 'ROLE_MODIFIED';

export type DispatchChannel = 'Print' | 'PDF' | 'WhatsApp' | 'Email';

export interface UserSession {
  id: string;
  name: string;
  email: string;
  role?: string;
  tier?: string;
  vaultId?: string;
  isPrimary?: boolean;
  isMainAdmin?: boolean;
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

export interface PropertyUnit {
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

export interface ReceiptDispatchRecord {
  id: string;
  channel: DispatchChannel;
  recipient: string;
  dispatchedAt: string;
  dispatchedBy: string;
  deliveryStatus: string;
}

export interface PropertyReceipt {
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
  dispatchHistory: ReceiptDispatchRecord[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface LandlordProfile {
  nameEN: string;
  nameAR: string;
  taxRegNo: string;
  contactPhone: string;
  contactEmail: string;
}

export interface PropertyWorkspace {
  vaultId: string;
  landlord: LandlordProfile;
  properties: PropertyUnit[];
  receipts: PropertyReceipt[];
  template: ReceiptTemplateConfig;
  updatedAt: string;
}

export interface RbacDirectoryUser {
  id: string;
  name: string;
  email: string;
  baseRole: string;
  status: 'active' | 'suspended';
  isPrimary?: boolean;
  isMainAdmin?: boolean;
  roles: string[];
  responsibilities: string[];
  privileges: PrivilegeKey[];
  lastLogin?: string;
}
