import 'dotenv/config';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import nodemailer from 'nodemailer';
import { createClient } from '@supabase/supabase-js';
import {
  registerPropertySuiteRoutes,
  resolveUserRbac,
  type PropertyPrivilege
} from './server/property-suite.ts';

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  'https://uswuncpkqbxohvevrhyn.supabase.co';
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  'sb_publishable_qbq3QgRsGK1kIf3VdxTQ6Q_0eVMzlSn';

function normalizeVerifiedWorkspaceRole(raw: unknown): 'owner' | 'manager' | 'contributor' | 'member' | 'viewer' | null {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'owner') return 'owner';
  if (val === 'manager') return 'manager';
  if (val === 'contributor') return 'contributor';
  if (val === 'member') return 'member';
  if (val === 'viewer') return 'viewer';
  return null;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getPort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const val = parseInt(process.argv[portArgIndex + 1], 10);
    if (!isNaN(val) && val > 0) return val;
  }
  return parseInt(process.env.PORT || '3000', 10);
}

function getHost(): string {
  const hostArgIndex = process.argv.indexOf('--host');
  if (hostArgIndex !== -1 && process.argv[hostArgIndex + 1]) {
    return process.argv[hostArgIndex + 1];
  }
  return process.env.HOST || '0.0.0.0';
}

const PORT = getPort();
const HOST = getHost();
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, 'data');
const DB_FILE = process.env.DB_FILE
  ? path.resolve(process.env.DB_FILE)
  : path.resolve(DATA_DIR, 'cloud-ledger-db.json');

const DIST_DIR = process.env.DIST_DIR
  ? path.resolve(process.env.DIST_DIR)
  : path.resolve(__dirname, 'dist');

// Ensure database storage directory exists
const DB_PARENT_DIR = path.dirname(DB_FILE);
if (!fs.existsSync(DB_PARENT_DIR)) {
  fs.mkdirSync(DB_PARENT_DIR, { recursive: true });
}
const ATTACHMENTS_ROOT = path.resolve(DATA_DIR, 'attachments');
if (!fs.existsSync(ATTACHMENTS_ROOT)) {
  fs.mkdirSync(ATTACHMENTS_ROOT, { recursive: true });
}
const ALLOWED_ATTACHMENT_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_RAW_ATTACHMENT_BYTES = 5 * 1024 * 1024;

function sanitizeAttachmentToken(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!/^[A-Za-z0-9_-]{3,96}$/.test(s)) return '';
  return s;
}

function resolveAttachmentFilePath(vaultId: string, docId: string): { vaultDir: string; filePath: string; safeVault: string; safeDoc: string } | null {
  const safeVault = sanitizeAttachmentToken(String(vaultId || '').toLowerCase());
  const safeDoc = sanitizeAttachmentToken(docId);
  if (!safeVault || !safeDoc) return null;
  const vaultDir = path.resolve(ATTACHMENTS_ROOT, safeVault);
  const filePath = path.resolve(vaultDir, `${safeDoc}.json`);
  if (!vaultDir.startsWith(ATTACHMENTS_ROOT + path.sep)) return null;
  if (!filePath.startsWith(vaultDir + path.sep)) return null;
  return { vaultDir, filePath, safeVault, safeDoc };
}

function hydrateMedicalCaseAttachmentsFromDisk(vaultId: string, cases: any[]): any[] {
  if (!Array.isArray(cases)) return [];
  return cases.map((c: any) => {
    if (!c || typeof c !== 'object') return c;
    const hydrateList = (arr: any[]) => Array.isArray(arr) ? arr.map((att: any) => {
      if (!att || typeof att !== 'object') return att;
      if (att.dataUrl) return att;
      const docId = att.docId || att.id;
      const loc = resolveAttachmentFilePath(vaultId, String(docId || ''));
      if (loc && fs.existsSync(loc.filePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(loc.filePath, 'utf-8'));
          if (parsed && typeof parsed.dataUrl === 'string' && parsed.dataUrl.startsWith('data:')) {
            return { ...att, dataUrl: parsed.dataUrl, storagePruned: false };
          }
        } catch (_) {}
      }
      return att;
    }) : arr;
    return {
      ...c,
      attachments: Array.isArray(c.attachments) ? hydrateList(c.attachments) : c.attachments,
      visits: Array.isArray(c.visits)
        ? c.visits.map((v: any) => v && typeof v === 'object' ? { ...v, attachments: hydrateList(v.attachments) } : v)
        : c.visits
    };
  });
}

const REQUIRED_PRODUCTION_ASSETS = [
  'index.html',
  'landing.html',
  'manifest.webmanifest',
  'sw.js',
  'styles/forecaster.css',
  'scripts/app-core.js',
  'scripts/app-modules.js',
  'scripts/extended-features.js',
  'scripts/pwa-bridge.js',
  'scripts/github-sync.js',
  'scripts/saas-subscription.js',
  'scripts/cloud-sync.js',
  'scripts/auth-manager.js',
  'scripts/supabase-bridge.js',
  'scripts/legal-modal.js',
  'scripts/workspace-controls.js',
  'scripts/expense-assistant.js'
];

function validateProductionBuild(distDir: string): { valid: boolean; errors: string[]; distDir: string } {
  const errors: string[] = [];
  try {
    if (!fs.existsSync(distDir)) {
      errors.push(`Production build directory does not exist: ${distDir}`);
      return { valid: false, errors, distDir };
    }
    const dirStat = fs.statSync(distDir);
    if (!dirStat.isDirectory()) {
      errors.push(`Production build path is not a directory: ${distDir}`);
      return { valid: false, errors, distDir };
    }
  } catch (err: any) {
    errors.push(`Cannot inspect production build directory (${distDir}): ${err?.message || 'Unknown error'}`);
    return { valid: false, errors, distDir };
  }

  for (const relAsset of REQUIRED_PRODUCTION_ASSETS) {
    const assetPath = path.join(distDir, relAsset);
    try {
      if (!fs.existsSync(assetPath)) {
        errors.push(`Missing required production artifact: ${relAsset}`);
        continue;
      }
      const stat = fs.statSync(assetPath);
      if (!stat.isFile() || stat.size === 0) {
        errors.push(`Invalid or empty production artifact: ${relAsset}`);
        continue;
      }
      fs.accessSync(assetPath, fs.constants.R_OK);
    } catch (err: any) {
      errors.push(`Unreadable production artifact (${relAsset}): ${err?.message || 'Permission denied'}`);
    }
  }

  const indexPath = path.join(distDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    try {
      const html = fs.readFileSync(indexPath, 'utf-8');
      if (!/<html/i.test(html)) {
        errors.push('Production index.html does not contain valid HTML document markup.');
      }
    } catch (err: any) {
      errors.push(`Cannot read production index.html: ${err?.message || 'Unknown error'}`);
    }
  }

  return { valid: errors.length === 0, errors, distDir };
}

import crypto from 'crypto';

export type UserRole = 'owner' | 'manager' | 'contributor' | 'member' | 'viewer' | 'main_admin';

interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  salt: string;
  tier: string;
  role: UserRole;
  isPrimary: boolean;
  isMainAdmin?: boolean; // Master system administrator of the entire app ecosystem
  isDemo?: boolean; // Dedicated interactive demo user for landing page showcase
  status?: 'active' | 'suspended';
  parentId?: string; // ID of the primary user who created this sub-user
  vaultId?: string; // ID of the isolated vault/database
  mustChangePassword?: boolean;
  temporaryPassword?: string; // Deprecated: never persisted
  resetTempPasswordHash?: string;
  resetTempPasswordSalt?: string;
  resetCredentialUsed?: boolean;
  propertyRole?: 'landlord' | 'tenant' | 'both';
  personalRentalId?: {
    nameAR?: string;
    nameEN?: string;
    nationalId?: string;
    idIssuePlace?: string;
    nationalityAR?: string;
    religionAR?: string;
    addressAR?: string;
    instapayPhone?: string;
    contactPhone?: string;
    contactEmail?: string;
    updatedAt?: string;
  };
  roles?: string[];
  responsibilities?: string[];
  privileges?: PropertyPrivilege[];
  avatarUrl?: string;
  failedLoginAttempts?: number;
  lockoutUntil?: number;
  resetTokenExpiresAt?: number;
  legal_accepted_at?: string;
  createdAt: string;
  lastLogin: string;
}

interface OutboxEmail {
  id: string;
  to: string;
  toName: string;
  subject: string;
  body: string;
  htmlBody: string;
  sentAt: string;
  status: 'delivered' | 'pending_transport' | 'failed';
  metadata: {
    userId: string;
    role: string;
    senderId: string;
    senderEmail: string;
  };
}

interface VaultData {
  vaultId: string;
  revision?: number;
  updatedAt: string;
  organizationId?: string;
  ownerEmail?: string;
  transactions: any[];
  accounts: any[];
  accountTransfers: any[];
  deletedTransactionIds?: string[];
  deletedTransferIds?: string[];
  installmentPlans?: any[];
  budgetLimits?: any;
  allocationsMode?: string;
  allocationsMonth?: string;
  customCategories?: any[];
  customSubcategories?: any[];
  categoryIconOverrides?: Record<string, string>;
  stockData?: any[];
  pharmacyData?: any[];
  medicalCases?: any[];
  medicalDeductionLogs?: any[];
  medicalFamilyMembers?: any[];
  spareParts?: any[];
  hiddenItems?: any[];
  vehicles?: any[];
  fuels?: any[];
  maint?: any[];
  rentalProperties?: any[];
  rentalContracts?: any[];
  rentalTenants?: any[];
  rentalReceipts?: any[];
  rentalDepositDeductions?: any[];
  rentalNotifications?: any[];
  rentalNotificationConfig?: any;
  rentalSuiteConfig?: any;
  userSettings?: any;
  profileUser?: any;
}

export interface ForecasterBackupEnvelope {
  format: 'forecaster-pro-backup';
  schemaVersion: '2.0.0';
  appVersion: string;
  exportedAt: string;
  organizationId: string;
  ownerEmail: string;
  ownerUserId: string;
  moduleFilter?: string;
  checksum: string;
  summary: {
    transactionsCount: number;
    accountsCount: number;
    transfersCount: number;
    installmentPlansCount: number;
    budgetLimitsSet: boolean;
    customCategoriesCount: number;
    stockItemsCount: number;
    pharmacyItemsCount: number;
    medicalCasesCount?: number;
    medicalDeductionLogsCount?: number;
    sparePartsCount: number;
    hiddenItemsCount: number;
    vehiclesCount: number;
    fuelLogsCount: number;
    maintenanceLogsCount: number;
    rentalPropertiesCount: number;
    rentalContractsCount: number;
    rentalTenantsCount: number;
    rentalReceiptsCount: number;
    rentalDepositDeductionsCount: number;
    rentalNotificationsCount: number;
    rentalSuiteConfigSet: boolean;
    totalRecords: number;
  };
  modules: {
    financial: {
      transactions: any[];
      accounts: any[];
      transfers: any[];
      installmentPlans?: any[];
    };
    budgets: {
      limits: any;
      allocationsMode?: string | null;
      allocationsMonth?: string | null;
      customCategories?: any[];
      customSubcategories?: any[];
      categoryIconOverrides?: Record<string, string>;
    };
    inventory: {
      stockData: any[];
      pharmacyData: any[];
      medicalCases?: any[];
      medicalDeductionLogs?: any[];
      spareParts: any[];
      hiddenItems: any[];
    };
    fleet: {
      vehicles: any[];
      fuels: any[];
      maint: any[];
    };
    rentals: {
      properties: any[];
      contracts: any[];
      tenants: any[];
      receipts: any[];
      depositDeductions: any[];
      notifications: any[];
      notificationConfig?: any;
      suiteConfig?: any;
    };
    settings: {
      theme?: string | null;
      userProfile?: any;
      notificationConfig?: any;
      autoSync?: boolean;
      familyMembers?: any[];
    };
  };
}

export interface PlatformUpdateConfig {
  version: string;
  minSupportedVersion: string;
  channel: 'production' | 'staging' | 'canary';
  lastReleasedAt: string;
  releaseNotes: string[];
  forceUpdateRequired: boolean;
  downloadUrl?: string;
  updateStatus: 'current' | 'update_available' | 'maintenance';
}

export interface StoredSmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  encryptedPass: string;
  iv: string;
  authTag: string;
  updatedAt: string;
  updatedBy: string;
}

export interface SystemConfig {
  maintenanceMode: {
    enabled: boolean;
    allowAdminBypass: boolean;
    message: string;
    scheduledUntil?: string;
    affectedPlatforms: ('web' | 'desktop' | 'mobile')[];
  };
  broadcastNotice: {
    enabled: boolean;
    type: 'info' | 'warning' | 'success' | 'urgent';
    message: string;
    linkUrl?: string;
    updatedAt: string;
  };
  platforms: {
    web: PlatformUpdateConfig;
    desktop: PlatformUpdateConfig;
    mobile: PlatformUpdateConfig;
  };
  featureFlags: {
    featureAiForecasting: boolean;
    featureStockMarket: boolean;
    featurePharmacyLedger: boolean;
    featureMultiCurrency: boolean;
    featureCloudSync: boolean;
    featureSubUsers: boolean;
    featureBiometricLock: boolean;
    featureExportReports: boolean;
    desktopOfflinePwaCache: boolean;
    mobileHapticFeedback: boolean;
    allowNewRegistrations: boolean;
  };
  smtpSettings?: StoredSmtpConfig;
  telemetry: {
    serverStartedAt: string;
    totalApiRequests: number;
  };
}

export interface AdminAuditLog {
  id: string;
  timestamp: string;
  adminEmail: string;
  action: string;
  category: 'platform_release' | 'feature_flag' | 'maintenance' | 'user_management' | 'security';
  details: string;
  metadata?: any;
}

interface CloudDatabase {
  version: string;
  vaults: Record<string, VaultData>;
  users?: Record<string, UserRecord>;
  tokens?: Record<string, { userId: string; createdAt?: number; expiresAt: number } | string>;
  outbox?: OutboxEmail[];
  systemConfig?: SystemConfig;
  auditLog?: AdminAuditLog[];
  propertyWorkspaces?: Record<string, any>;
  propertyAuditEvents?: any[];
}

// In-memory cache + atomic persistent disk store with snapshot recovery
const DB_PRE_CLEANUP_SNAPSHOT = `${DB_FILE}.pre-cleanup.bak`;
const VAULT_SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
let dbPersistReadOnlyReason: string | null = null;

function createVaultSafetySnapshot(vaultId: string, reason: string, vault: VaultData, propWs?: any): boolean {
  try {
    const safeVaultId = String(vaultId || 'default').replace(/[^a-z0-9_-]/gi, '_');
    const safeReason = String(reason || 'snapshot').replace(/[^a-z0-9_-]/gi, '_');
    const snapPath = path.join(VAULT_SNAPSHOTS_DIR, `${safeVaultId}-${safeReason}-${Date.now()}.bak.json`);
    const payload = JSON.stringify({
      capturedAt: new Date().toISOString(),
      reason,
      vaultId,
      vault,
      propertyWorkspace: propWs || null
    }, null, 2);
    return writeTextFileAtomically(snapPath, payload);
  } catch (err: any) {
    console.error('[CloudSync DB] Failed to write vault safety snapshot:', err?.message || 'Unknown error');
    return false;
  }
}

function isValidDatabaseShape(candidate: any): candidate is CloudDatabase {
  return Boolean(
    candidate &&
    typeof candidate === 'object' &&
    !Array.isArray(candidate) &&
    candidate.vaults &&
    typeof candidate.vaults === 'object' &&
    !Array.isArray(candidate.vaults)
  );
}

function writeTextFileAtomically(targetPath: string, content: string): boolean {
  const dir = path.dirname(targetPath);
  const tempFile = path.join(
    dir,
    `.${path.basename(targetPath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  let fd: number | null = null;
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fd = fs.openSync(tempFile, 'w', 0o600);
    fs.writeSync(fd, content, null, 'utf-8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tempFile, targetPath);
    return true;
  } catch (err: any) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch {}
    console.error('[CloudSync DB] Atomic file write failed:', err?.message || 'Unknown error');
    return false;
  }
}

function cleanupStaleTempFiles(): void {
  try {
    if (!fs.existsSync(DB_PARENT_DIR)) return;
    const base = path.basename(DB_FILE);
    for (const entry of fs.readdirSync(DB_PARENT_DIR)) {
      if (
        (entry === `${base}.tmp` || (entry.startsWith(`.${base}.`) && entry.endsWith('.tmp'))) &&
        entry !== base
      ) {
        try {
          fs.unlinkSync(path.join(DB_PARENT_DIR, entry));
        } catch {}
      }
    }
  } catch {}
}

function createPreCleanupSnapshot(preStateRaw?: string): boolean {
  try {
    let snapshotContent = preStateRaw;
    if (!snapshotContent && fs.existsSync(DB_FILE)) {
      snapshotContent = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(snapshotContent);
      if (!isValidDatabaseShape(parsed)) {
        return false;
      }
    }
    if (!snapshotContent) return false;
    return writeTextFileAtomically(DB_PRE_CLEANUP_SNAPSHOT, snapshotContent);
  } catch (err: any) {
    console.error('[CloudSync DB] Failed to create pre-cleanup snapshot:', err?.message || 'Unknown error');
    return false;
  }
}

interface DatabaseLoadResult {
  db: CloudDatabase;
  loadedFromDisk: boolean;
  recoveredFromSnapshot: boolean;
  unavailableError: string | null;
}

function createEmptyDatabase(): CloudDatabase {
  return {
    version: '1.0.0',
    vaults: {},
    users: {},
    tokens: {},
    outbox: []
  };
}

function loadDatabase(): DatabaseLoadResult {
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!isValidDatabaseShape(parsed)) {
        throw new Error('Invalid database schema shape.');
      }
      cleanupStaleTempFiles();
      return { db: parsed, loadedFromDisk: true, recoveredFromSnapshot: false, unavailableError: null };
    } catch (err: any) {
      console.error('[CloudSync DB] Error reading database file:', err?.message || 'Unknown error');
      // Attempt automatic recovery from pre-cleanup snapshot if available and valid
      if (fs.existsSync(DB_PRE_CLEANUP_SNAPSHOT)) {
        try {
          const snapRaw = fs.readFileSync(DB_PRE_CLEANUP_SNAPSHOT, 'utf-8');
          const snapParsed = JSON.parse(snapRaw);
          if (isValidDatabaseShape(snapParsed)) {
            try {
              const corruptCopy = `${DB_FILE}.corrupt.${Date.now()}.bak`;
              fs.copyFileSync(DB_FILE, corruptCopy);
            } catch {}
            const restored = writeTextFileAtomically(DB_FILE, snapRaw);
            if (restored) {
              cleanupStaleTempFiles();
              console.warn('[CloudSync DB] Recovered primary database from pre-cleanup snapshot.');
              return { db: snapParsed, loadedFromDisk: true, recoveredFromSnapshot: true, unavailableError: null };
            }
          }
        } catch (snapErr: any) {
          console.error('[CloudSync DB] Snapshot recovery failed:', snapErr?.message || 'Unknown error');
        }
      }
      return {
        db: createEmptyDatabase(),
        loadedFromDisk: false,
        recoveredFromSnapshot: false,
        unavailableError: 'Existing database file could not be read or parsed; write-protection enabled.'
      };
    }
  }

  // Primary DB missing: check if an interrupted cleanup/write left a recoverable pre-cleanup snapshot
  if (fs.existsSync(DB_PRE_CLEANUP_SNAPSHOT)) {
    try {
      const snapRaw = fs.readFileSync(DB_PRE_CLEANUP_SNAPSHOT, 'utf-8');
      const snapParsed = JSON.parse(snapRaw);
      if (isValidDatabaseShape(snapParsed)) {
        const restored = writeTextFileAtomically(DB_FILE, snapRaw);
        if (restored) {
          console.warn('[CloudSync DB] Restored missing primary database from pre-cleanup snapshot.');
          return { db: snapParsed, loadedFromDisk: true, recoveredFromSnapshot: true, unavailableError: null };
        }
      }
    } catch {}
  }

  return { db: createEmptyDatabase(), loadedFromDisk: false, recoveredFromSnapshot: false, unavailableError: null };
}

function saveDatabase(targetDb: CloudDatabase): boolean {
  if (dbPersistReadOnlyReason) {
    console.warn('[CloudSync DB] Save skipped while database is write-protected.');
    return false;
  }
  return writeTextFileAtomically(DB_FILE, JSON.stringify(targetDb, null, 2));
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const checkHash = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(checkHash, 'hex'), Buffer.from(expectedHash, 'hex'));
  } catch (err) {
    return false;
  }
}

function validateStrongPassword(password: string): { valid: boolean; message?: string } {
  if (!password || typeof password !== 'string') {
    return { valid: false, message: 'Password is required.' };
  }
  if (password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one numeric digit (0-9).' };
  }
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password)) {
    return { valid: false, message: 'Password must contain at least one special symbol (e.g. !@#$%^&*).' };
  }
  return { valid: true };
}

const isProductionEnv = process.env.NODE_ENV === 'production';
const rawAllowedOrigins = process.env.ALLOWED_ORIGINS || '';
const customAllowedOrigins = new Set(
  rawAllowedOrigins
    .split(',')
    .map(s => s.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);

if (process.env.APP_URL) {
  try {
    const appOrigin = new URL(process.env.APP_URL).origin.toLowerCase();
    customAllowedOrigins.add(appOrigin);
  } catch (_) {}
}

if (isProductionEnv && customAllowedOrigins.size === 0) {
  console.warn('[Security] ALLOWED_ORIGINS is not configured in production mode. All cross-origin CORS requests will fail closed (HTTP 403); only verified same-origin requests are permitted.');
}

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true; // Same-origin, direct browser navigation, cURL, PWA standalone mode
  const lower = origin.toLowerCase().trim().replace(/\/+$/, '');
  if (customAllowedOrigins.has(lower)) return true;

  // Local development loopback is allowed strictly outside production mode
  if (!isProductionEnv && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(lower)) {
    return true;
  }

  return false;
}

function isSameOriginRequest(req: express.Request, origin: string | undefined): boolean {
  if (!origin) return true;
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') return false;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const originProto = parsedOrigin.protocol.replace(/:$/, '').toLowerCase();
  if (originProto !== 'http' && originProto !== 'https') return false;
  const originHost = parsedOrigin.host.toLowerCase();

  const rawForwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const rawDirectHost = String(req.headers.host || '').trim().toLowerCase();
  const rawForwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();

  if (rawForwardedHost && originHost === rawForwardedHost) {
    return rawForwardedProto ? originProto === rawForwardedProto : true;
  }

  if (rawDirectHost && originHost === rawDirectHost) {
    if (rawForwardedProto) return originProto === rawForwardedProto;
    const isLoopbackHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(rawDirectHost);
    return isLoopbackHost ? originProto === req.protocol.toLowerCase() : true;
  }

  return false;
}

function isDemoModeEnabled(): boolean {
  const raw = (process.env.ENABLE_DEMO_MODE || '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function generateTemporaryPassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const charset = letters + digits;
  const chars: string[] = [
    letters.charAt(crypto.randomInt(0, letters.length)),
    digits.charAt(crypto.randomInt(0, digits.length))
  ];
  for (let i = 0; i < 8; i++) {
    chars.push(charset.charAt(crypto.randomInt(0, charset.length)));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return `Temp-${chars.join('')}!`;
}

const SMTP_SEAL_KEY_FILE = path.join(DB_PARENT_DIR, '.smtp-seal.key');
let cachedEphemeralSmtpSealKey: Buffer | null = null;

function getSmtpSealKey(): Buffer {
  const envSealSecret = (process.env.SMTP_SEAL_SECRET || '').trim();
  if (envSealSecret) {
    return crypto.createHash('sha256').update(envSealSecret).digest();
  }
  try {
    if (fs.existsSync(SMTP_SEAL_KEY_FILE)) {
      const hex = fs.readFileSync(SMTP_SEAL_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const generated = crypto.randomBytes(32);
    if (!fs.existsSync(DB_PARENT_DIR)) {
      fs.mkdirSync(DB_PARENT_DIR, { recursive: true });
    }
    fs.writeFileSync(SMTP_SEAL_KEY_FILE, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    if (!cachedEphemeralSmtpSealKey) {
      cachedEphemeralSmtpSealKey = crypto.randomBytes(32);
    }
    return cachedEphemeralSmtpSealKey;
  }
}

function encryptSmtpPassword(plain: string): { encryptedPass: string; iv: string; authTag: string } {
  const key = getSmtpSealKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedPass: enc.toString('base64'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex')
  };
}

function decryptSmtpPassword(cfg?: StoredSmtpConfig | null): string {
  if (!cfg || !cfg.encryptedPass || !cfg.iv || !cfg.authTag) return '';
  try {
    const key = getSmtpSealKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(cfg.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(cfg.authTag, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(cfg.encryptedPass, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function getStoredAdminSmtpCredentials(): {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  updatedAt?: string;
} | null {
  try {
    const cfg = db?.systemConfig?.smtpSettings;
    if (!cfg || !cfg.enabled || !cfg.host || !cfg.user) return null;
    const pass = decryptSmtpPassword(cfg);
    if (!pass) return null;
    return {
      host: cfg.host.trim(),
      port: Number(cfg.port) || 465,
      secure: typeof cfg.secure === 'boolean' ? cfg.secure : Number(cfg.port) === 465,
      user: cfg.user.trim(),
      pass,
      from: (cfg.from || `Forecaster Pro <${cfg.user.trim()}>`).trim(),
      updatedAt: cfg.updatedAt
    };
  } catch {
    return null;
  }
}

function getEmailTransportSource(): 'env' | 'admin_config' | 'none' {
  if ((process.env.RESEND_API_KEY || '').trim()) {
    return 'env';
  }
  const envHost = (process.env.SMTP_HOST || '').trim();
  const envUser = (process.env.SMTP_USER || '').trim();
  const envPass = (process.env.SMTP_PASS || '').trim();
  const allowUnauth = (process.env.SMTP_ALLOW_UNAUTH || '').trim().toLowerCase() === 'true';
  if (envHost && ((envUser && envPass) || allowUnauth)) {
    return 'env';
  }
  if (getStoredAdminSmtpCredentials()) {
    return 'admin_config';
  }
  return 'none';
}

function getEmailTransportProvider(): 'smtp' | 'resend' | 'none' {
  if ((process.env.RESEND_API_KEY || '').trim()) {
    return 'resend';
  }
  const source = getEmailTransportSource();
  if (source !== 'none') {
    return 'smtp';
  }
  return 'none';
}

function isEmailTransportConfigured(): boolean {
  return getEmailTransportProvider() !== 'none';
}

function getSafeEmailStatus() {
  const provider = getEmailTransportProvider();
  const source = getEmailTransportSource();
  if (source === 'env' && provider === 'resend') {
    return {
      configured: true,
      provider: 'resend' as const,
      source: 'env' as const,
      from: (process.env.SMTP_FROM || process.env.SMTP_USER || '').trim() || undefined,
      hasPassword: true
    };
  }
  if (source === 'env' && provider === 'smtp') {
    const port = parseInt(process.env.SMTP_PORT || '587', 10) || 587;
    const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
    const secure = secureEnv ? secureEnv === 'true' : port === 465;
    return {
      configured: true,
      provider: 'smtp' as const,
      source: 'env' as const,
      host: (process.env.SMTP_HOST || '').trim(),
      port,
      secure,
      user: (process.env.SMTP_USER || '').trim() || undefined,
      from: (process.env.SMTP_FROM || process.env.SMTP_USER || '').trim() || undefined,
      hasPassword: Boolean((process.env.SMTP_PASS || '').trim())
    };
  }
  const stored = getStoredAdminSmtpCredentials();
  if (source === 'admin_config' && stored) {
    return {
      configured: true,
      provider: 'smtp' as const,
      source: 'admin_config' as const,
      host: stored.host,
      port: stored.port,
      secure: stored.secure,
      user: stored.user,
      from: stored.from,
      hasPassword: true,
      updatedAt: stored.updatedAt
    };
  }
  const rawStored = db?.systemConfig?.smtpSettings;
  return {
    configured: false,
    provider: 'none' as const,
    source: 'none' as const,
    host: rawStored?.host || undefined,
    port: rawStored?.port || undefined,
    secure: rawStored?.secure,
    user: rawStored?.user || undefined,
    from: rawStored?.from || undefined,
    hasPassword: Boolean(rawStored?.encryptedPass)
  };
}

function getSanitizedSystemConfig(cfg?: SystemConfig) {
  if (!cfg) return cfg;
  const { smtpSettings, ...rest } = cfg as any;
  if (!smtpSettings) return rest;
  return {
    ...rest,
    smtpSettings: {
      enabled: !!smtpSettings.enabled,
      host: smtpSettings.host,
      port: smtpSettings.port,
      secure: !!smtpSettings.secure,
      user: smtpSettings.user,
      from: smtpSettings.from,
      hasPassword: Boolean(smtpSettings.encryptedPass),
      updatedAt: smtpSettings.updatedAt,
      updatedBy: smtpSettings.updatedBy
    }
  };
}

function createSmtpTransporter() {
  const source = getEmailTransportSource();
  if (source === 'admin_config') {
    const stored = getStoredAdminSmtpCredentials();
    if (!stored) {
      throw new Error('Stored SMTP configuration is invalid or unreadable.');
    }
    const transportOptions: any = {
      host: stored.host,
      port: stored.port,
      secure: stored.secure,
      auth: { user: stored.user, pass: stored.pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    };
    if (!stored.secure && stored.port === 587) {
      transportOptions.requireTLS = true;
      transportOptions.tls = { minVersion: 'TLSv1.2' };
    } else if (stored.secure) {
      transportOptions.tls = { minVersion: 'TLSv1.2' };
    }
    return {
      transporter: nodemailer.createTransport(transportOptions),
      host: stored.host,
      port: stored.port,
      secure: stored.secure,
      fromAddress: stored.from
    };
  }

  const host = (process.env.SMTP_HOST || '').trim();
  const port = parseInt(process.env.SMTP_PORT || '587', 10) || 587;
  const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureEnv ? secureEnv === 'true' : port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const allowUnauth = (process.env.SMTP_ALLOW_UNAUTH || '').trim().toLowerCase() === 'true';

  const transportOptions: any = {
    host,
    port,
    secure,
    auth: user && pass ? { user, pass } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  };

  if (!secure && port === 587 && !allowUnauth) {
    transportOptions.requireTLS = true;
    transportOptions.tls = { minVersion: 'TLSv1.2' };
  } else if (secure) {
    transportOptions.tls = { minVersion: 'TLSv1.2' };
  }

  return {
    transporter: nodemailer.createTransport(transportOptions),
    host,
    port,
    secure,
    fromAddress: (process.env.SMTP_FROM || user || 'Forecaster Pro <security@forecasterpro.local>').trim()
  };
}

function sanitizeEmailErrorMessage(err: any): string {
  let msg = String(err?.message || 'Email transport error');
  const stored = getStoredAdminSmtpCredentials();
  const secrets = [
    process.env.SMTP_PASS,
    process.env.RESEND_API_KEY,
    process.env.SMTP_USER,
    stored?.pass,
    stored?.user
  ]
    .map(v => (v || '').trim())
    .filter(Boolean);
  for (const secret of secrets) {
    if (msg.includes(secret)) {
      msg = msg.split(secret).join('[REDACTED]');
    }
  }
  return msg;
}

async function dispatchOutboundEmail(opts: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: boolean; provider: 'smtp' | 'resend' | 'none'; status: 'delivered' | 'pending_transport' | 'failed'; error?: string }> {
  const provider = getEmailTransportProvider();
  const fromAddress = (process.env.SMTP_FROM || process.env.SMTP_USER || 'Forecaster Pro <security@forecasterpro.local>').trim();

  if (provider === 'resend') {
    try {
      const apiKey = (process.env.RESEND_API_KEY || '').trim();
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [opts.to],
          subject: opts.subject,
          text: opts.text,
          html: opts.html
        })
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.error(`[Email] Resend delivery failed with HTTP ${resp.status}.`);
        return { sent: false, provider, status: 'failed', error: `Resend HTTP ${resp.status}: ${errText.slice(0, 120)}` };
      }
      return { sent: true, provider, status: 'delivered' };
    } catch (err: any) {
      const cleanErr = sanitizeEmailErrorMessage(err);
      console.error('[Email] Resend delivery error:', cleanErr);
      return { sent: false, provider, status: 'failed', error: cleanErr };
    }
  }

  if (provider === 'smtp') {
    try {
      const { transporter, fromAddress: smtpFrom } = createSmtpTransporter();

      await transporter.sendMail({
        from: smtpFrom,
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
        html: opts.html
      });
      return { sent: true, provider, status: 'delivered' };
    } catch (err: any) {
      const cleanErr = sanitizeEmailErrorMessage(err);
      console.error('[Email] SMTP delivery error:', cleanErr);
      return { sent: false, provider, status: 'failed', error: cleanErr };
    }
  }

  return {
    sent: false,
    provider: 'none',
    status: 'pending_transport',
    error: 'No SMTP or Resend email transport configured.'
  };
}

function sendSubUserWelcomeEmail(subUser: UserRecord, tempPass: string, owner: UserRecord): OutboxEmail {
  const roleDescriptions: Record<UserRole, string> = {
    main_admin: 'Master app owner with full centralized cross-platform control across Website, Desktop, and Mobile.',
    owner: 'Full workspace administration and user management.',
    manager: 'Full operational and financial access to transactions, inventory, vehicles, rentals, and cloud sync.',
    contributor: 'Operational access to log daily expenses, income, transfers, inventory usage, and fleet records.',
    member: 'Operational access to log daily expenses, income, transfers, inventory usage, and fleet records.',
    viewer: 'Read-only access to view charts, financial summaries, transaction logs, inventory, and vehicle reports.'
  };

  const subject = `Welcome to Forecaster Pro - Your ${subUser.role.toUpperCase()} Account Credentials`;
  
  const publicAppUrl = (process.env.APP_URL || 'https://ais-dev-q3th3h2uljnuvgwbip4gc3-332131690289.europe-west2.run.app').trim();

  const textBody = `Hello ${subUser.name},

You have been granted access as a ${subUser.role.toUpperCase()} to the Forecaster Pro workspace by ${owner.name} (${owner.email}).

Account Credentials:
• Login Email: ${subUser.email}
• Temporary Password: ${tempPass}
• Assigned Role: ${subUser.role.toUpperCase()}

Role Privileges:
${roleDescriptions[subUser.role] || ''}

SECURITY REQUIREMENT:
This temporary password was generated automatically. For your security, you are required to change your password immediately upon your first login. The system will automatically prompt you to create your new personal password upon sign-in.

Sign in to Forecaster Pro:
${publicAppUrl}

Best regards,
Forecaster Pro Team`;

  const htmlBody = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
  <div style="background: linear-gradient(135deg, #1d4ed8, #2563eb); padding: 24px; color: #ffffff;">
    <h1 style="margin: 0; font-size: 20px; font-weight: 800;">Forecaster Pro</h1>
    <p style="margin: 4px 0 0 0; font-size: 12px; opacity: 0.9;">Role-Based Workspace Invitation</p>
  </div>
  <div style="padding: 24px;">
    <h2 style="margin: 0 0 12px 0; font-size: 17px; color: #0f172a;">Hello ${subUser.name},</h2>
    <p style="font-size: 13.5px; line-height: 1.5; color: #334155;">
      <strong>${owner.name}</strong> has created a sub-user account for you in the Forecaster Pro ledger with the role of 
      <span style="display: inline-block; padding: 2px 8px; background: #eff6ff; color: #1d4ed8; font-weight: bold; border-radius: 6px; font-size: 11px; text-transform: uppercase;">${subUser.role}</span>.
    </p>

    <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin: 18px 0;">
      <h3 style="margin: 0 0 10px 0; font-size: 12px; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px;">Your Account Credentials</h3>
      <table style="width: 100%; font-size: 13px; border-collapse: collapse;">
        <tr>
          <td style="padding: 5px 0; color: #64748b; width: 140px;">Login Email:</td>
          <td style="padding: 5px 0; font-weight: 700; color: #0f172a;">${subUser.email}</td>
        </tr>
        <tr>
          <td style="padding: 5px 0; color: #64748b;">Temporary Password:</td>
          <td style="padding: 5px 0;"><code style="background: #e0f2fe; color: #0284c7; padding: 3px 8px; border-radius: 6px; font-weight: bold; font-family: monospace; font-size: 13px; border: 1px solid #bae6fd;">${tempPass}</code></td>
        </tr>
        <tr>
          <td style="padding: 5px 0; color: #64748b;">Assigned Role:</td>
          <td style="padding: 5px 0; font-weight: 700; color: #0f172a; text-transform: capitalize;">${subUser.role}</td>
        </tr>
      </table>
    </div>

    <div style="background: #fffbeb; border-left: 4px solid #f59e0b; padding: 12px 14px; border-radius: 0 8px 8px 0; margin-bottom: 20px;">
      <p style="margin: 0; font-size: 12px; color: #92400e; font-weight: 600;">
        ⚠️ Required on First Login: This password is temporary. You will be prompted to create your own new permanent password as soon as you sign in.
      </p>
    </div>

    <p style="font-size: 12.5px; color: #64748b; line-height: 1.5;">
      <strong>Role Privileges:</strong> ${roleDescriptions[subUser.role]}
    </p>

    <div style="margin-top: 24px; text-align: center;">
      <a href="${publicAppUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 24px; border-radius: 8px; font-weight: bold; font-size: 13px;">Sign In to Your Account</a>
    </div>
  </div>
  <div style="background: #f1f5f9; padding: 12px 24px; font-size: 11px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0;">
    Forecaster Pro • Unified Financial &amp; Multi-Role Ledger
  </div>
</div>`;

  const emailRecord: OutboxEmail = {
    id: 'mail_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    to: subUser.email,
    toName: subUser.name,
    subject,
    body: textBody.replace(tempPass, '[REDACTED_ON_STORAGE]'),
    htmlBody: htmlBody.replace(tempPass, '[REDACTED_ON_STORAGE]'),
    sentAt: new Date().toISOString(),
    status: isEmailTransportConfigured() ? 'delivered' : 'pending_transport',
    metadata: {
      userId: subUser.id,
      role: subUser.role,
      senderId: owner.id,
      senderEmail: owner.email
    }
  };

  if (!db.outbox) db.outbox = [];
  db.outbox.unshift(emailRecord);

  if (isEmailTransportConfigured()) {
    void dispatchOutboundEmail({
      to: subUser.email,
      subject,
      text: textBody,
      html: htmlBody
    }).then(result => {
      if (!result.sent) {
        emailRecord.status = result.status;
        saveDatabase(db);
      }
    }).catch(() => {});
  }

  return emailRecord;
}

const dbLoadResult = loadDatabase();
let db = dbLoadResult.db;
if (dbLoadResult.unavailableError) {
  dbPersistReadOnlyReason = dbLoadResult.unavailableError;
  console.error('[CloudSync DB] Startup load entered write-protected mode to prevent overwriting existing data.');
}
let startupStructuralChanged = !dbLoadResult.loadedFromDisk && !dbPersistReadOnlyReason;

if (!db.users) {
  db.users = {};
  if (dbLoadResult.loadedFromDisk) startupStructuralChanged = true;
}
if (!db.tokens) {
  db.tokens = {};
  if (dbLoadResult.loadedFromDisk) startupStructuralChanged = true;
}
if (!db.outbox) {
  db.outbox = [];
  if (dbLoadResult.loadedFromDisk) startupStructuralChanged = true;
}

// Secure Initial Administrator & Opt-In Demo Provisioning
function hasNonDemoMainAdmin(targetDb: CloudDatabase): boolean {
  return Object.values(targetDb.users || {}).some(
    u => !u.isDemo && (!!u.isMainAdmin || u.role === 'main_admin')
  );
}

function provisionInitialAdministrator(
  targetDb: CloudDatabase,
  rawEmail?: string,
  rawPassword?: string
): { provisioned: boolean; reason?: string; adminUserId?: string } {
  if (!targetDb.users) targetDb.users = {};

  // Allow initial provisioning ONLY when zero non-demo administrators exist
  if (hasNonDemoMainAdmin(targetDb)) {
    return {
      provisioned: false,
      reason: 'An administrator account already exists.'
    };
  }

  const cleanEmail = (rawEmail || '').trim().toLowerCase();
  const secret = rawPassword ? rawPassword.trim() : '';

  if (!cleanEmail || !secret) {
    return {
      provisioned: false,
      reason: 'INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD must be configured to provision an initial administrator.'
    };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return {
      provisioned: false,
      reason: 'INITIAL_ADMIN_EMAIL must be a valid email address.'
    };
  }

  const pwdValidation = validateStrongPassword(secret);
  if (secret.length < 10 || !pwdValidation.valid) {
    return {
      provisioned: false,
      reason: 'INITIAL_ADMIN_PASSWORD must be at least 10 characters and meet strong complexity requirements (uppercase, lowercase, number, and symbol).'
    };
  }

  // Never hijack or escalate an existing non-admin account sharing the configured email
  const collidingUser = Object.values(targetDb.users).find(
    u => u.email.toLowerCase() === cleanEmail
  );
  if (collidingUser) {
    return {
      provisioned: false,
      reason: 'Cannot provision initial administrator: configured email belongs to an existing account.'
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const user: UserRecord = {
    id: 'usr_main_admin_' + crypto.randomBytes(6).toString('hex'),
    name: 'System Administrator',
    email: cleanEmail,
    passwordHash: hashPassword(secret, salt),
    salt,
    tier: 'Master Admin Suite',
    role: 'main_admin',
    isPrimary: true,
    isMainAdmin: true,
    status: 'active',
    vaultId: 'shared-main-vault',
    mustChangePassword: true,
    createdAt: new Date().toISOString(),
    lastLogin: ''
  };
  targetDb.users[user.id] = user;
  return {
    provisioned: true,
    adminUserId: user.id
  };
}

function provisionDemoUser(
  targetDb: CloudDatabase,
  options: { enabled: boolean; email?: string; password?: string }
): { provisioned: boolean; skipped?: boolean; reason?: string } {
  if (!options.enabled) {
    return { provisioned: false, skipped: true, reason: 'Demo mode disabled.' };
  }
  if (!targetDb.users) targetDb.users = {};

  const cleanEmail = (options.email || 'demo@forecasterpro.com').trim().toLowerCase();
  const existingByEmail = Object.values(targetDb.users).find(
    u => u.email.toLowerCase() === cleanEmail
  );

  // Never overwrite or hijack a legitimate non-demo account
  if (existingByEmail && !existingByEmail.isDemo) {
    return {
      provisioned: false,
      skipped: true,
      reason: 'Refusing to overwrite an existing non-demo user account.'
    };
  }

  const existingDemo = existingByEmail || targetDb.users['usr_demo_showcase'];
  if (existingDemo && existingDemo.isDemo) {
    // Enforce non-owner confinement without resetting existing credentials
    existingDemo.isDemo = true;
    existingDemo.isMainAdmin = false;
    existingDemo.isPrimary = false;
    if (existingDemo.role === 'owner' || existingDemo.role === 'main_admin') {
      existingDemo.role = 'manager';
    }
    existingDemo.vaultId = 'demo-showcase-vault';
    existingDemo.name = 'Demo Showcase Explorer';
    return { provisioned: false, reason: 'Existing demo account verified.' };
  }

  const explicitPass = options.password ? options.password.trim() : '';
  if (explicitPass) {
    const pwdCheck = validateStrongPassword(explicitPass);
    if (explicitPass.length < 10 || !pwdCheck.valid) {
      return {
        provisioned: false,
        skipped: true,
        reason: 'DEMO_USER_PASSWORD must be at least 10 characters and meet strong password complexity requirements.'
      };
    }
  }

  // Generate unguessable high-entropy secret when DEMO_USER_PASSWORD is not explicitly set
  const demoSecret = explicitPass || `${crypto.randomBytes(32).toString('hex')}!Aa1`;
  const salt = crypto.randomBytes(16).toString('hex');
  const demoUser: UserRecord = {
    id: 'usr_demo_showcase',
    name: 'Demo Showcase Explorer',
    email: cleanEmail,
    passwordHash: hashPassword(demoSecret, salt),
    salt,
    tier: 'Interactive Demo Suite',
    role: 'manager',
    isPrimary: false,
    isDemo: true,
    isMainAdmin: false,
    status: 'active',
    vaultId: 'demo-showcase-vault',
    mustChangePassword: false,
    createdAt: new Date().toISOString(),
    lastLogin: ''
  };
  targetDb.users[demoUser.id] = demoUser;
  return { provisioned: true };
}

const adminProvisionResult = provisionInitialAdministrator(
  db,
  process.env.INITIAL_ADMIN_EMAIL,
  process.env.INITIAL_ADMIN_PASSWORD
);
if (adminProvisionResult.provisioned) {
  startupStructuralChanged = true;
  console.log('[Security] Initial administrator account provisioned securely.');
} else if (!hasNonDemoMainAdmin(db) && adminProvisionResult.reason) {
  console.warn(`[Security] Administrator bootstrap skipped: ${adminProvisionResult.reason}`);
}

const demoProvisionResult = provisionDemoUser(db, {
  enabled: isDemoModeEnabled(),
  email: process.env.DEMO_USER_EMAIL,
  password: process.env.DEMO_USER_PASSWORD
});
if (demoProvisionResult.provisioned) {
  startupStructuralChanged = true;
  console.log('[Security] Demo showcase account provisioned in isolated demo vault.');
} else if (demoProvisionResult.skipped && isDemoModeEnabled() && demoProvisionResult.reason) {
  console.warn(`[Security] Demo account provisioning skipped: ${demoProvisionResult.reason}`);
}

if (!db.auditLog) db.auditLog = [];

// Break-glass administrator recovery (operator-controlled).
// Anyone who can set deployment secrets already controls the server, so this is a safe
// recovery path when the email-based reset cannot deliver (no SMTP/Resend configured) or
// the admin is locked out / suspended. It applies ONCE per distinct secret value and
// forces a password change at next sign-in. Remove ADMIN_RECOVERY_PASSWORD afterwards.
function applyAdminRecovery(
  targetDb: CloudDatabase,
  rawEmail?: string,
  rawPassword?: string
): { applied: boolean; reason?: string } {
  const secret = (rawPassword || '').trim();
  if (!secret) return { applied: false };

  const pwdCheck = validateStrongPassword(secret);
  if (secret.length < 10 || !pwdCheck.valid) {
    return {
      applied: false,
      reason: 'ADMIN_RECOVERY_PASSWORD must be at least 10 characters with upper, lower, digit and symbol.'
    };
  }

  const cleanEmail = (rawEmail || '').trim().toLowerCase();
  const users = Object.values(targetDb.users || {}).filter(u => !u.isDemo);
  const admins = users.filter(u => !!u.isMainAdmin || u.role === 'main_admin');

  let target = cleanEmail ? users.find(u => u.email.toLowerCase() === cleanEmail) : undefined;
  if (!target && !cleanEmail && admins.length === 1) target = admins[0];

  if (!target) {
    if (cleanEmail && admins.length === 0) {
      // No administrator exists at all (e.g. database was reset): create one from the recovery credentials.
      const created = provisionInitialAdministrator(targetDb, cleanEmail, secret);
      if (created.provisioned) {
        (targetDb as any).adminRecoveryFingerprint = crypto
          .createHash('sha256').update(`${cleanEmail}|${secret}`).digest('hex');
        return { applied: true };
      }
      return { applied: false, reason: created.reason };
    }
    return {
      applied: false,
      reason: 'No matching account found. Set ADMIN_RECOVERY_EMAIL to the exact administrator email.'
    };
  }

  // Safety: recovery only ever targets a main administrator, never an ordinary user.
  if (!target.isMainAdmin && target.role !== 'main_admin') {
    return { applied: false, reason: 'Recovery target is not a main administrator account.' };
  }

  const fingerprint = crypto.createHash('sha256').update(`${target.email.toLowerCase()}|${secret}`).digest('hex');
  if ((targetDb as any).adminRecoveryFingerprint === fingerprint) {
    return { applied: false, reason: 'Recovery credential already applied.' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  target.passwordHash = hashPassword(secret, salt);
  target.salt = salt;
  target.mustChangePassword = true;
  target.status = 'active';
  target.failedLoginAttempts = 0;
  delete target.lockoutUntil;
  delete target.resetTempPasswordHash;
  delete target.resetTempPasswordSalt;
  delete target.resetTokenExpiresAt;
  (targetDb as any).adminRecoveryFingerprint = fingerprint;
  return { applied: true };
}

{
  const recovery = applyAdminRecovery(
    db,
    process.env.ADMIN_RECOVERY_EMAIL || process.env.INITIAL_ADMIN_EMAIL,
    process.env.ADMIN_RECOVERY_PASSWORD
  );
  if (recovery.applied) {
    startupStructuralChanged = true;
    const rEmail = (process.env.ADMIN_RECOVERY_EMAIL || process.env.INITIAL_ADMIN_EMAIL || 'administrator').trim();
    logAdminAction(rEmail, 'ADMIN_RECOVERY_APPLIED', 'security',
      'Operator-controlled administrator recovery applied at startup (password reset, lockout cleared, password change required).');
    console.log('[Security] Administrator recovery applied. Sign in, change the password, then remove ADMIN_RECOVERY_PASSWORD.');
  } else if (recovery.reason && recovery.reason !== 'Recovery credential already applied.') {
    console.warn(`[Security] Administrator recovery skipped: ${recovery.reason}`);
  }
}

if (!db.systemConfig) {
  db.systemConfig = {
    maintenanceMode: {
      enabled: false,
      allowAdminBypass: true,
      message: 'Forecaster Pro is currently undergoing scheduled platform upgrades. We will be back online shortly.',
      scheduledUntil: '',
      affectedPlatforms: ['web', 'desktop', 'mobile']
    },
    broadcastNotice: {
      enabled: false,
      type: 'info',
      message: 'Welcome to Forecaster Pro Master Suite. Full cross-platform update controls enabled.',
      linkUrl: '',
      updatedAt: new Date().toISOString()
    },
    platforms: {
      web: {
        version: '2.5.0',
        minSupportedVersion: '2.0.0',
        channel: 'production',
        lastReleasedAt: new Date().toISOString(),
        releaseNotes: [
          'Full Main Admin Control Suite activated',
          'Cross-Platform Version & Update Channel Management',
          'Multi-Tenant Database Isolation & Sub-User Engine'
        ],
        forceUpdateRequired: false,
        updateStatus: 'current'
      },
      desktop: {
        version: '2.5.0',
        minSupportedVersion: '2.0.0',
        channel: 'production',
        lastReleasedAt: new Date().toISOString(),
        releaseNotes: [
          'Desktop PWA Bridge & Native Window controls',
          'Offline persistent SQLite/IndexedDB caching',
          'Hardware-accelerated Financial Visualization Canvas'
        ],
        forceUpdateRequired: false,
        downloadUrl: 'https://ais-pre-q3th3h2uljnuvgwbip4gc3-332131690289.europe-west2.run.app',
        updateStatus: 'current'
      },
      mobile: {
        version: '2.5.0',
        minSupportedVersion: '2.0.0',
        channel: 'production',
        lastReleasedAt: new Date().toISOString(),
        releaseNotes: [
          'Mobile WebAPK & iOS Safari PWA Standalone optimizations',
          'Fluid touch gestures & Mobile Pull-to-Refresh',
          'Biometric Lock & Instant Background Cloud Sync'
        ],
        forceUpdateRequired: false,
        downloadUrl: 'https://ais-pre-q3th3h2uljnuvgwbip4gc3-332131690289.europe-west2.run.app',
        updateStatus: 'current'
      }
    },
    featureFlags: {
      featureAiForecasting: true,
      featureStockMarket: true,
      featurePharmacyLedger: true,
      featureMultiCurrency: true,
      featureCloudSync: true,
      featureSubUsers: true,
      featureBiometricLock: true,
      featureExportReports: true,
      desktopOfflinePwaCache: true,
      mobileHapticFeedback: true,
      allowNewRegistrations: true
    },
    telemetry: {
      serverStartedAt: new Date().toISOString(),
      totalApiRequests: 0
    }
  };
}

function logAdminAction(adminEmail: string, action: string, category: AdminAuditLog['category'], details: string, metadata?: any) {
  if (!db.auditLog) db.auditLog = [];
  const entry: AdminAuditLog = {
    id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
    timestamp: new Date().toISOString(),
    adminEmail,
    action,
    category,
    details,
    metadata
  };
  db.auditLog.unshift(entry);
  if (db.auditLog.length > 250) {
    db.auditLog = db.auditLog.slice(0, 250);
  }
  saveDatabase(db);
  return entry;
}

// Normalize user roles and vault assignments without hardcoded account IDs or env escalation
Object.values(db.users).forEach(u => {
  if (u.temporaryPassword !== undefined) {
    delete u.temporaryPassword;
    startupStructuralChanged = true;
  }
  if (u.isDemo) {
    u.isMainAdmin = false;
    u.isPrimary = false;
    if (u.role === 'owner' || u.role === 'main_admin') {
      u.role = 'manager';
    }
    if (!u.vaultId) {
      u.vaultId = 'demo-showcase-vault';
      startupStructuralChanged = true;
    }
  } else if (u.isMainAdmin || u.role === 'main_admin') {
    if (u.role !== 'main_admin' || !u.isMainAdmin) startupStructuralChanged = true;
    u.role = 'main_admin';
    u.isMainAdmin = true;
    u.tier = u.tier || 'Master Admin Suite';
  } else if (!u.role) {
    u.role = u.isPrimary ? 'owner' : 'member';
    startupStructuralChanged = true;
  }
  if (!u.vaultId) {
    if (u.parentId) {
      const parent = (db.users || {})[u.parentId];
      u.vaultId = parent?.vaultId || 'shared-main-vault';
    } else if (u.isMainAdmin || u.role === 'main_admin') {
      u.vaultId = 'shared-main-vault';
    } else {
      u.vaultId = 'vault_' + u.id;
    }
    startupStructuralChanged = true;
  }
  // Ensure the vault exists in db.vaults
  if (!db.vaults[u.vaultId]) {
    db.vaults[u.vaultId] = {
      vaultId: u.vaultId,
      revision: 0,
      updatedAt: new Date().toISOString(),
      transactions: [],
      accounts: [],
      accountTransfers: [],
      stockData: [],
      pharmacyData: [],
      medicalCases: [],
      medicalDeductionLogs: [],
      medicalFamilyMembers: [],
      vehicles: [],
      fuels: [],
      maint: [],
      budgetLimits: { income: 0, expense: 0 }
    };
    startupStructuralChanged = true;
  }
});

// 1. Dedicated Demo Showcase Vault (Seeded only when ENABLE_DEMO_MODE=true)
const DEMO_VAULT_ID = 'demo-showcase-vault';
if (isDemoModeEnabled()) {
  const existingDemoVault = db.vaults[DEMO_VAULT_ID];
  if (!existingDemoVault) {
    startupStructuralChanged = true;
  }
  db.vaults[DEMO_VAULT_ID] = {
    vaultId: DEMO_VAULT_ID,
    revision: Number(existingDemoVault?.revision || 0),
    updatedAt: existingDemoVault?.updatedAt || new Date().toISOString(),
    transactions: [
      { id: 'tx_demo_1', date: '2026-10-01', description: 'Direct Deposit Monthly Salary (Demo)', category: 'Salary', type: 'income', amount: 3100.00, accountId: 'acc_demo_cib' },
      { id: 'tx_demo_2', date: '2026-10-02', description: 'Apartment Monthly Lease (Demo)', category: 'Rent', type: 'expense', amount: 800.00, accountId: 'acc_demo_cib' },
      { id: 'tx_demo_3', date: '2026-10-04', description: 'Consulting Project Fee (Demo)', category: 'Freelance', type: 'income', amount: 400.00, accountId: 'acc_demo_wallet' },
      { id: 'tx_demo_4', date: '2026-10-05', description: 'Monthly Utility Bills (Demo)', category: 'Utilities', type: 'expense', amount: 150.00, accountId: 'acc_demo_cash' },
      { id: 'exp_mnt_mnt_sample_40k', date: '2026-10-15', category: 'Transportation', subcategory: 'Vehicle Maintenance', icon: '🚗', amount: 1300.00, description: 'Vehicle Maintenance: Generic Sedan (ABC 1234) — 40,000 km Periodic Service: Synthetic Engine Oil & Filter', type: 'expense', accountId: 'acc_demo_cib', refType: 'maintenance', refId: 'mnt_sample_40k' },
      { id: 'exp_fuel_fuel_sample_1', date: '2026-10-22', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 595.00, description: 'Vehicle Fuel: Generic Sedan (ABC 1234) — 42.5L (Full tank - Octane 95)', type: 'expense', accountId: 'acc_demo_cib', refType: 'fuel', refId: 'fuel_sample_1' },
      { id: 'exp_fuel_fuel_sample_2', date: '2026-10-25', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 560.00, description: 'Vehicle Fuel: Sample Sedan S (XYZ 9876) — 40L (Weekly commute refill)', type: 'expense', accountId: 'acc_demo_cib', refType: 'fuel', refId: 'fuel_sample_2' },
      { id: 'exp_fuel_fuel_sample_3', date: '2026-10-30', category: 'Transportation', subcategory: 'Fuel & Petrol', icon: '🚗', amount: 532.00, description: 'Vehicle Fuel: Generic Sedan (ABC 1234) — 38L (Highway & City driving fill-up)', type: 'expense', accountId: 'acc_demo_cash', refType: 'fuel', refId: 'fuel_sample_3' }
    ],
    accounts: [
      { id: 'acc_demo_cash', type: 'cash', label: '💵 Sample Cash Wallet (Demo)', initialBalance: 1500, createdAt: new Date().toISOString() },
      { id: 'acc_demo_cib', type: 'card', label: '💳 Sample Bank Card (Demo)', network: 'Visa', mode: 'Debit', bank: 'Sample Bank', initialBalance: 12000, createdAt: new Date().toISOString() },
      { id: 'acc_demo_wallet', type: 'wallet', label: '📱 Sample Mobile Wallet (Demo)', kind: 'Digital', provider: 'Sample Wallet', initialBalance: 2500, createdAt: new Date().toISOString() }
    ],
    accountTransfers: [],
    stockData: [
      { id: 'stk_demo_1', name: 'Olive Oil Extra Virgin', category: 'Groceries', currentStock: 2, minStock: 3, unit: 'Bottle', unitPrice: 180, dailyDepletion: 0.1, expiryDate: '2027-01-01' },
      { id: 'part_engine_oil', name: 'Synthetic Motor Oil 5W-30', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (ABC 1234)', quantity: 5, unit: 'bottle', price: 650, threshold: 2, lifespan: 10000, sku: 'OIL-SYN-5W30', consumptionLogs: [] },
      { id: 'part_oil_filter', name: 'OEM Oil Filter Cartridge', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (ABC 1234)', quantity: 4, unit: 'pcs', price: 200, threshold: 1, lifespan: 10000, sku: 'FLT-OEM-123', consumptionLogs: [] },
      { id: 'part_brake_pads', name: 'Front Ceramic Brake Pads', itemType: 'vehicle-spare-part', category: 'Spare Parts', targetVehicleOrUnit: 'Generic Sedan (ABC 1234)', quantity: 2, unit: 'set', price: 850, threshold: 1, lifespan: 40000, sku: 'BRK-CER-F', consumptionLogs: [] }
    ],
    pharmacyData: [
      {
        id: 'phm_demo_omega',
        name: 'Omega-3 Fish Oil 1000mg',
        category: 'Vitamins & Supplements',
        currentStock: 60,
        quantity: 60,
        minStock: 10,
        unit: 'capsules',
        price: 320,
        unitPrice: 320,
        threshold: 10,
        doseQty: 1,
        dosage: '1 capsule daily after breakfast',
        schedules: ['after_breakfast'],
        reason: 'Cardiovascular & cognitive health',
        prodDate: '2026-09-01',
        expDate: '2027-12-31',
        accountId: 'acc_demo_cib',
        consumptionLogs: []
      },
      {
        id: 'phm_demo_panadol',
        name: 'Panadol Extra 500mg',
        category: 'Analgesics & Antipyretics',
        currentStock: 24,
        quantity: 24,
        minStock: 6,
        unit: 'tablets',
        price: 45,
        unitPrice: 45,
        threshold: 6,
        doseQty: 1,
        dosage: '1 tablet after breakfast and after dinner',
        schedules: ['after_breakfast', 'after_dinner'],
        reason: 'Mild headache & joint ache relief',
        prodDate: '2026-08-15',
        expDate: '2027-06-30',
        accountId: 'acc_demo_cash',
        consumptionLogs: []
      },
      {
        id: 'phm_demo_magnesium',
        name: 'Magnesium Glycinate 400mg',
        category: 'Minerals & Sleep',
        currentStock: 30,
        quantity: 30,
        minStock: 5,
        unit: 'tablets',
        price: 280,
        unitPrice: 280,
        threshold: 5,
        doseQty: 1,
        dosage: '1 tablet after dinner',
        schedules: ['after_dinner'],
        reason: 'Muscle relaxation & restorative sleep',
        prodDate: '2026-09-10',
        expDate: '2028-01-31',
        accountId: 'acc_demo_cib',
        consumptionLogs: []
      },
      {
        id: 'phm_demo_catafast',
        name: 'Catafast 50mg',
        category: 'Analgesics & Anti-inflammatory',
        currentStock: 10,
        quantity: 10,
        minStock: 3,
        unit: 'sachets',
        price: 65,
        unitPrice: 65,
        threshold: 3,
        doseQty: 1,
        dosage: '1 sachet dissolved in water after lunch',
        schedules: ['after_lunch'],
        reason: 'Acute joint pain & migraine relief',
        prodDate: '2026-07-01',
        expDate: '2027-11-30',
        accountId: 'acc_demo_cash',
        consumptionLogs: []
      },
      {
        id: 'phm_demo_neurobion',
        name: 'Neurobion B12 Forte',
        category: 'Vitamins & Injections',
        currentStock: 6,
        quantity: 6,
        minStock: 2,
        unit: 'ampules',
        price: 85,
        unitPrice: 85,
        threshold: 2,
        doseQty: 1,
        dosage: '1 ampule IM injection weekly',
        schedules: [],
        reason: 'Peripheral nerve revitalization',
        prodDate: '2026-08-01',
        expDate: '2027-10-31',
        accountId: 'acc_demo_cib',
        consumptionLogs: []
      },
      {
        id: 'phm_demo_dolfen',
        name: 'Dolfen 25mg',
        category: 'Antipyretic & Analgesic',
        currentStock: 5,
        quantity: 5,
        minStock: 2,
        unit: 'suppositories',
        price: 35,
        unitPrice: 35,
        threshold: 2,
        doseQty: 1,
        dosage: '1 suppository before bedtime as needed',
        schedules: ['before_bed'],
        reason: 'Rapid fever reduction',
        prodDate: '2026-06-01',
        expDate: '2027-08-31',
        accountId: 'acc_demo_cash',
        consumptionLogs: []
      }
    ],
    vehicles: [
      {
        id: 'veh_sample_hatchback_1',
        make: 'Generic Motors',
        model: 'Hatchback Compact',
        year: 2022,
        plate: 'PLT 1001',
        ownerName: 'Sample Registered Owner',
        trafficUnit: 'Regional Traffic Unit',
        bodyType: 'Hatchback',
        color: 'Silver',
        fuelType: 'Petrol',
        engineCc: 1600,
        cylinders: 4,
        engineNumber: 'ENG-1001',
        chassisNumber: 'CHS-1001',
        insuranceNumber: 'INS-1001',
        licenseIssueDate: '2026-02-28',
        licenseExpiryDate: '2027-03-01',
        inspectionYear: 2029,
        odometer: 45000,
        nextMaintenanceOdometer: 50000,
        createdAt: '2026-02-28T10:00:00.000Z'
      },
      { id: 'veh_sample_sedan_1', make: 'Generic Motors', model: 'Sedan X', year: 2024, plate: 'ABC 1234', odometer: 45250, nextMaintenanceOdometer: 50000, createdAt: '2026-08-01T10:00:00.000Z' },
      { id: 'veh_sample_sedan_2', make: 'Sample Auto', model: 'Sedan S', year: 2023, plate: 'XYZ 9876', odometer: 28400, nextMaintenanceOdometer: 30000, createdAt: '2026-08-05T12:00:00.000Z' }
    ],
    fuels: [
      { id: 'fuel_sample_1', vehicleId: 'veh_sample_sedan_1', dateTime: '2026-10-22T15:30', odometer: 44600, liters: 42.5, cost: 595, accountId: 'acc_demo_cib', notes: 'Full tank - Octane 95', transportationType: 'Fuel' },
      { id: 'fuel_sample_2', vehicleId: 'veh_sample_sedan_2', dateTime: '2026-10-25T09:15', odometer: 28400, liters: 40, cost: 560, accountId: 'acc_demo_cib', notes: 'Weekly commute refill', transportationType: 'Fuel' },
      { id: 'fuel_sample_3', vehicleId: 'veh_sample_sedan_1', dateTime: '2026-10-30T11:45', odometer: 45250, liters: 38, cost: 532, accountId: 'acc_demo_cash', notes: 'Highway & City driving fill-up', transportationType: 'Fuel' }
    ],
    maint: [
      {
        id: 'mnt_sample_40k',
        vehicleId: 'veh_sample_sedan_1',
        date: '2026-10-15',
        odometer: 40000,
        nextMaintenanceOdometer: 50000,
        description: '40,000 km Periodic Service: Synthetic Engine Oil, Filter & Spark Plugs',
        laborCost: 450,
        partsCost: 850,
        totalCost: 1300,
        parts: [
          { partId: 'part_engine_oil', name: 'Synthetic Motor Oil 5W-30', quantity: 1, unit: 'bottle', unitCost: 650, lifespan: 10000 },
          { id: 'part_oil_filter', partId: 'part_oil_filter', name: 'OEM Oil Filter Cartridge', quantity: 1, unit: 'pcs', unitCost: 200, lifespan: 10000 }
        ],
        accountId: 'acc_demo_cib',
        txnId: 'exp_mnt_mnt_sample_40k'
      }
    ],
    rentalProperties: [
      {
        id: 'prop_pi_101',
        code: 'NV-4B',
        name: 'Sample Residence — Apt 4B',
        nameAR: 'مبنى سكني نموذجي — شقة 4B',
        address: 'Sample District, Unit 101',
        unitType: 'Residential',
        monthlyRent: 24000,
        currency: 'EGP',
        status: 'Occupied',
        tenantName: 'Sample Tenant A',
        tenantPhone: '+000-000-0001',
        tenantEmail: 'tenant-a@demo.invalid'
      },
      {
        id: 'prop_pi_102',
        code: 'ZM-OFF2',
        name: 'Sample Executive Suite 204',
        nameAR: 'مكتب إداري نموذجي 204',
        address: 'Commercial Business District, Suite 204',
        unitType: 'Office',
        monthlyRent: 38500,
        currency: 'EGP',
        status: 'Occupied',
        tenantName: 'Sample Tenant B',
        tenantPhone: '+000-000-0002',
        tenantEmail: 'tenant-b@demo.invalid'
      },
      {
        id: 'prop_pi_103',
        code: 'NC-V08',
        name: 'Sample Villa Unit 08',
        nameAR: 'فيلا نموذجية 08',
        address: 'Residential Compound Sector 3',
        unitType: 'Villa',
        monthlyRent: 65000,
        currency: 'EGP',
        status: 'Vacant',
        tenantName: '',
        tenantPhone: '',
        tenantEmail: ''
      }
    ],
    rentalContracts: [
      {
        id: 'rc_demo_101',
        propertyId: 'prop_pi_101',
        property: 'Sample Residence — Apt 4B',
        tenantName: 'Sample Tenant A',
        phone: '+000-000-0001',
        email: 'tenant-a@demo.invalid',
        startDate: '2026-01-01',
        endDate: '2027-12-31',
        rentAmount: 24000,
        frequency: 'Monthly',
        status: 'Active'
      },
      {
        id: 'rc_demo_102',
        propertyId: 'prop_pi_102',
        property: 'Sample Executive Suite 204',
        tenantName: 'Sample Tenant B',
        phone: '+000-000-0002',
        email: 'tenant-b@demo.invalid',
        startDate: '2026-03-01',
        endDate: '2028-02-28',
        rentAmount: 38500,
        frequency: 'Monthly',
        status: 'Active'
      }
    ],
    medicalCases: [
      {
        id: 'medcase_demo_1',
        createdAt: '2026-10-12T09:00:00.000Z',
        updatedAt: '2026-10-12T09:00:00.000Z',
        title: 'Seasonal Tension Headache (Demo)',
        patientName: 'Demo Family Member',
        date: '2026-10-12',
        status: 'ongoing',
        notes: 'Demo clinic follow-up; 1 tablet after breakfast as needed.',
        medications: [
          {
            deductionId: 'medded_demo_1',
            pharmacyItemId: 'phm_demo_panadol',
            itemNameSnapshot: 'Panadol Extra 500mg',
            quantityDeducted: 2,
            unit: 'tablets',
            deductedAt: '2026-10-12T09:05:00.000Z',
            note: 'Initial relief dose',
            stockBefore: 26,
            stockAfter: 24
          }
        ]
      }
    ],
    medicalDeductionLogs: [
      {
        id: 'medded_demo_1',
        createdAt: '2026-10-12T09:05:00.000Z',
        medicalCaseId: 'medcase_demo_1',
        medicalCaseTitle: 'Seasonal Tension Headache (Demo)',
        patientName: 'Demo Family Member',
        pharmacyItemId: 'phm_demo_panadol',
        itemNameSnapshot: 'Panadol Extra 500mg',
        quantityDeducted: 2,
        stockBefore: 26,
        stockAfter: 24,
        unit: 'tablets',
        note: 'Initial relief dose',
        status: 'deducted'
      }
    ],
    budgetLimits: { income: 3500, expense: 2000 }
  };
}

// 2. Default & Master Administrator Vault (shared-main-vault) (100% Clean First-Time Use Account)
const DEFAULT_VAULT_ID = 'shared-main-vault';

const DEMO_SEED_IDS = new Set([
  'veh_sample_hatchback_1', 'veh_sample_sedan_1', 'veh_sample_sedan_2',
  'fuel_sample_1', 'fuel_sample_2', 'fuel_sample_3',
  'mnt_sample_40k',
  'part_engine_oil', 'part_oil_filter', 'part_brake_pads', 'stk_demo_1',
  'phm_med_omega', 'phm_med_panadol', 'phm_med_magnesium', 'phm_med_catafast', 'phm_med_neurobion', 'phm_med_dolfen', 'stk_panadol',
  'medcase_demo_1', 'medded_demo_1',
  'tx_init_1', 'tx_init_2', 'tx_init_3', 'tx_init_4', 'tx_init_5', 'tx_init_6', 'tx_init_7', 'tx_init_8',
  'tx_demo_1', 'tx_demo_2', 'tx_demo_3', 'tx_demo_4',
  'exp_mnt_mnt_sample_40k', 'exp_fuel_fuel_sample_1', 'exp_fuel_fuel_sample_2', 'exp_fuel_fuel_sample_3',
  'exp_phm_omega', 'exp_phm_panadol', 'exp_phm_magnesium', 'exp_phm_catafast',
  'prop_pi_101', 'prop_pi_102', 'prop_pi_103', 'rc_demo_101', 'rc_demo_102', 'rcp_pi_001', 'rcp_pi_002'
]);

if (!db.vaults[DEFAULT_VAULT_ID]) {
  db.vaults[DEFAULT_VAULT_ID] = {
    vaultId: DEFAULT_VAULT_ID,
    revision: 0,
    updatedAt: new Date().toISOString(),
    transactions: [],
    accounts: [],
    accountTransfers: [],
    stockData: [],
    pharmacyData: [],
    medicalCases: [],
    medicalDeductionLogs: [],
    medicalFamilyMembers: [],
    vehicles: [],
    fuels: [],
    maint: [],
    budgetLimits: { income: 0, expense: 0 }
  };
  startupStructuralChanged = true;
} else {
  // Ensure non-demo primary vault never retains forged demo records
  const v = db.vaults[DEFAULT_VAULT_ID];
  const filterNonDemo = (arr: any[] | undefined): any[] | undefined => {
    if (!Array.isArray(arr)) return arr;
    const next = arr.filter((item: any) => item && !DEMO_SEED_IDS.has(item.id));
    if (next.length !== arr.length) startupStructuralChanged = true;
    return next;
  };
  v.transactions = filterNonDemo(v.transactions) || [];
  v.vehicles = filterNonDemo(v.vehicles);
  v.fuels = filterNonDemo(v.fuels);
  v.maint = filterNonDemo(v.maint);
  v.stockData = filterNonDemo(v.stockData);
  v.pharmacyData = filterNonDemo(v.pharmacyData);
  v.medicalCases = filterNonDemo(v.medicalCases);
  v.medicalDeductionLogs = filterNonDemo(v.medicalDeductionLogs);
}

// Safely prune ONLY malformed or already-expired tokens on startup with pre-cleanup snapshot & atomic update
function cleanupExpiredSessionsOnStartup(targetDb: CloudDatabase): {
  prunedCount: number;
  preservedCount: number;
  snapshotCreated: boolean;
  aborted: boolean;
} {
  if (dbPersistReadOnlyReason) {
    console.warn('[CloudSync DB] Skipping startup session cleanup because database is write-protected.');
    return {
      prunedCount: 0,
      preservedCount: Object.keys(targetDb.tokens || {}).length,
      snapshotCreated: false,
      aborted: true
    };
  }
  if (!targetDb.tokens || typeof targetDb.tokens !== 'object') {
    targetDb.tokens = {};
    return { prunedCount: 0, preservedCount: 0, snapshotCreated: false, aborted: false };
  }

  const now = Date.now();
  const keysToRemove: string[] = [];
  let preservedCount = 0;

  for (const [tokKey, entry] of Object.entries(targetDb.tokens)) {
    const isMalformed =
      typeof entry === 'string' ||
      !entry ||
      typeof entry !== 'object' ||
      typeof (entry as any).userId !== 'string' ||
      !(entry as any).userId.trim() ||
      typeof (entry as any).expiresAt !== 'number' ||
      !Number.isFinite((entry as any).expiresAt);
    const isExpired = !isMalformed && (entry as any).expiresAt <= now;

    if (isMalformed || isExpired) {
      keysToRemove.push(tokKey);
    } else {
      preservedCount++;
    }
  }

  if (keysToRemove.length === 0) {
    return { prunedCount: 0, preservedCount, snapshotCreated: false, aborted: false };
  }

  // Create recoverable snapshot BEFORE modifying the live database
  const snapshotCreated = fs.existsSync(DB_FILE)
    ? createPreCleanupSnapshot()
    : createPreCleanupSnapshot(JSON.stringify(targetDb, null, 2));

  if (!snapshotCreated) {
    console.error('[CloudSync DB] Aborting startup session cleanup: unable to write recoverable pre-cleanup snapshot.');
    return { prunedCount: 0, preservedCount, snapshotCreated: false, aborted: true };
  }

  const previousTokens = { ...targetDb.tokens };
  try {
    for (const tokKey of keysToRemove) {
      delete targetDb.tokens[tokKey];
    }
    if (!saveDatabase(targetDb)) {
      targetDb.tokens = previousTokens;
      console.error('[CloudSync DB] Startup session cleanup write failed; rolled back in-memory token state.');
      return { prunedCount: 0, preservedCount, snapshotCreated, aborted: true };
    }
    return { prunedCount: keysToRemove.length, preservedCount, snapshotCreated, aborted: false };
  } catch (err: any) {
    targetDb.tokens = previousTokens;
    console.error('[CloudSync DB] Startup session cleanup failed:', err?.message || 'Unknown error');
    return { prunedCount: 0, preservedCount, snapshotCreated, aborted: true };
  }
}

const startupCleanupResult = cleanupExpiredSessionsOnStartup(db);
if (!dbPersistReadOnlyReason && startupStructuralChanged && startupCleanupResult.prunedCount === 0) {
  if (fs.existsSync(DB_FILE)) {
    createPreCleanupSnapshot();
  }
  saveDatabase(db);
}

// Rate Limiting Storage & Middleware
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
function createRateLimiter(
  windowMs: number,
  maxRequests: number,
  message: string,
  options: { applyLoopbackBoost?: boolean } = {}
) {
  const applyLoopbackBoost = options.applyLoopbackBoost !== false;
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const effectiveLimit = (applyLoopbackBoost && isLoopback) ? Math.max(maxRequests, 120) : maxRequests;
    const now = Date.now();
    const normPath = ((req.baseUrl || '') + (req.path || '')).replace(/\/+$/, '').toLowerCase() || '/';
    const key = `${normPath}:${ip}`;

    if (rateLimitMap.size > 2000) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (now > v.resetAt) rateLimitMap.delete(k);
      }
    }

    let record = rateLimitMap.get(key);
    if (!record || now > record.resetAt) {
      record = { count: 1, resetAt: now + windowMs };
      rateLimitMap.set(key, record);
      return next();
    }

    record.count++;
    if (record.count > effectiveLimit) {
      const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ ok: false, error: message || 'Too many attempts. Please try again shortly.' });
    }

    next();
  };
}

const loginLimiter = createRateLimiter(60 * 1000, 10, 'Too many login attempts. Please wait 1 minute before trying again.');
const registerLimiter = createRateLimiter(60 * 1000, 5, 'Too many registration attempts. Please wait 1 minute before trying again.');
const passwordResetLimiter = createRateLimiter(60 * 1000, 10, 'Too many password reset requests. Please wait 1 minute before trying again.');
const demoLoginLimiter = createRateLimiter(
  60 * 1000,
  5,
  'Too many demo login attempts. Please wait 1 minute before trying again.',
  { applyLoopbackBoost: false }
);

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 Days Session Expiration

function createSessionToken(userId: string, ttlMs: number = TOKEN_TTL_MS): string {
  if (!db.tokens) db.tokens = {};
  const token = 'tok_' + crypto.randomBytes(24).toString('hex');
  db.tokens[token] = {
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + ttlMs
  };
  return token;
}

function getUserIdFromToken(token: string): string | null {
  if (!token || !db.tokens || !db.tokens[token]) return null;
  const tokenEntry: any = db.tokens[token];

  // Invalidate legacy string tokens that lack expiration timestamps
  if (typeof tokenEntry === 'string') {
    delete db.tokens[token];
    saveDatabase(db);
    return null;
  }

  if (typeof tokenEntry === 'object' && tokenEntry.userId) {
    if (!tokenEntry.expiresAt || Date.now() > tokenEntry.expiresAt) {
      delete db.tokens[token];
      saveDatabase(db);
      return null;
    }
    return tokenEntry.userId;
  }
  return null;
}

function revokeUserSessions(userId: string): number {
  if (!db.tokens) return 0;
  let count = 0;
  Object.keys(db.tokens).forEach(t => {
    const entry: any = db.tokens![t];
    const uId = typeof entry === 'string' ? entry : entry?.userId;
    if (uId === userId) {
      delete db.tokens![t];
      count++;
    }
  });
  if (count > 0) {
    saveDatabase(db);
  }
  return count;
}

const SESSION_COOKIE_NAME = 'fp_session';

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function extractRequestToken(req: express.Request): string {
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (bearer) return bearer;
  const cookies = parseCookieHeader(req.headers.cookie);
  return (cookies[SESSION_COOKIE_NAME] || '').trim();
}

function isHttpsContext(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req.secure || proto.includes('https'));
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const secure = isHttpsContext(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`,
    secure ? 'SameSite=None' : 'SameSite=Lax'
  ];
  if (secure) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const secure = isHttpsContext(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax'
  ];
  if (secure) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function resolveTokenUser(token: string): UserRecord | null {
  const userId = getUserIdFromToken(token);
  if (!userId) return null;
  const user = (db.users || {})[userId];
  if (!user || user.status === 'suspended') return null;
  if (user.isDemo && !isDemoModeEnabled()) return null;
  return user;
}

function getAuthenticatedUser(req: express.Request, res: express.Response): UserRecord | null {
  const token = extractRequestToken(req);

  if (!token) {
    res.status(401).json({ ok: false, error: 'Authentication required. Missing session token.' });
    return null;
  }

  const user = resolveTokenUser(token);
  if (!user) {
    res.status(401).json({ ok: false, error: 'Session expired or invalid. Please sign in again.' });
    return null;
  }

  return user;
}

function requireVaultAccess(
  req: express.Request,
  res: express.Response,
  targetVaultId: string,
  requiredPermission: 'read' | 'write' | 'delete' | 'manage' | 'export' | 'restore' = 'read'
): UserRecord | null {
  const user = getAuthenticatedUser(req, res);
  if (!user) return null;

  // Demo user confinement: demo accounts are strictly restricted to non-owner access within demo-showcase-vault
  if (user.isDemo) {
    if (!isDemoModeEnabled()) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Demo mode is disabled in this environment.' });
      return null;
    }
    if (targetVaultId !== 'demo-showcase-vault') {
      res.status(403).json({ ok: false, error: 'Access forbidden: Demo accounts cannot access production workspaces.' });
      return null;
    }
    if (requiredPermission === 'manage' || requiredPermission === 'restore') {
      res.status(403).json({ ok: false, error: 'Access forbidden: Demo accounts do not have owner management or restoration privileges.' });
      return null;
    }
  }

  const cleanTarget = (targetVaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
  const userVault = (user.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();

  const isMaster = (!!user.isMainAdmin || user.role === 'main_admin') && !user.isDemo;
  const isOwnerPrivilege = !user.isDemo && (user.role === 'owner' || !!user.isPrimary);
  if (!isMaster && userVault !== cleanTarget) {
    res.status(403).json({ ok: false, error: 'Access forbidden: You do not have permission to access this data vault.' });
    return null;
  }

  // Server-Side Role-Based Access Control (RBAC):
  // 1. 'viewer' role is strictly read-only across all modules
  if (requiredPermission !== 'read' && user.role === 'viewer') {
    res.status(403).json({ ok: false, error: 'Access forbidden: Read-only viewer accounts are not authorized to modify workspace data.' });
    return null;
  }

  // 2. 'restore' permission: Only workspace owners and system master admins can restore backups
  if (requiredPermission === 'restore') {
    if (!isOwnerPrivilege && !isMaster) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Only workspace owners can restore database backups.' });
      return null;
    }
  }

  // 3. 'export' permission: Only workspace owners and managers can export organization backups/reports
  if (requiredPermission === 'export') {
    if (!isOwnerPrivilege && user.role !== 'manager' && !isMaster) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Member and Viewer accounts cannot export organization data.' });
      return null;
    }
  }

  // 4. 'manage' permission: Only workspace owners and master admins can delete payment accounts or alter org structure
  if (requiredPermission === 'manage') {
    if (!isOwnerPrivilege && !isMaster) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Only workspace owners are authorized to perform this administrative operation.' });
      return null;
    }
  }

  // 5. 'delete' permission on transactions: 'member', 'contributor', and 'viewer' cannot delete, only 'owner', 'manager', or 'main_admin'
  if (requiredPermission === 'delete') {
    if (user.role === 'member' || user.role === 'contributor' || user.role === 'viewer') {
      res.status(403).json({ ok: false, error: 'Access forbidden: Contributor/Member accounts cannot delete transactions.' });
      return null;
    }
  }

  return user;
}

/**
 * Resolve Express `trust proxy` explicitly from `process.env.TRUST_PROXY`.
 *
 * Security posture:
 * - Defaults safely to `false` when unset, empty, `0`, or `false` so direct clients
 *   cannot forge `X-Forwarded-For` headers to bypass rate limiting or spoof `req.ip`.
 * - Accepts an explicit non-negative hop count (`1`..`10`) or explicit trusted proxy
 *   presets/addresses (`loopback`, `linklocal`, `uniquelocal`, or valid IP/CIDR list).
 * - Never fails open on `true` or unrecognized values; invalid values fall back to `false`
 *   with a startup warning.
 */
function resolveTrustProxySetting(rawEnvValue?: string): {
  setting: boolean | number | string | string[];
  warning?: string;
} {
  const raw = (rawEnvValue || '').trim();
  if (!raw) {
    return { setting: false };
  }

  const lower = raw.toLowerCase();
  if (lower === 'false' || lower === '0') {
    return { setting: false };
  }

  // Reject blanket wildcard `true` because trusting arbitrary forwarders allows header spoofing.
  if (lower === 'true' || lower === 'all' || lower === '*') {
    return {
      setting: false,
      warning: `[Security Config] Ignoring unsafe TRUST_PROXY="${raw}". Specify an exact hop count (e.g. "1") or trusted proxy IP/CIDR. Defaulting to false.`
    };
  }

  if (/^\d+$/.test(raw)) {
    const hops = parseInt(raw, 10);
    if (hops >= 1 && hops <= 10) {
      return { setting: hops };
    }
    return {
      setting: false,
      warning: `[Security Config] Invalid TRUST_PROXY hop count "${raw}" (must be 0..10). Defaulting to false.`
    };
  }

  const allowedPresets = new Set(['loopback', 'linklocal', 'uniquelocal']);
  const tokens = raw.split(',').map(s => s.trim()).filter(Boolean);
  const ipOrCidrRegex = /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|[0-9a-fA-F:]+(?:\/\d{1,3})?)$/;
  if (tokens.length > 0 && tokens.every(t => allowedPresets.has(t.toLowerCase()) || (t.includes('.') || t.includes(':')) && ipOrCidrRegex.test(t))) {
    const normalized = tokens.map(t => allowedPresets.has(t.toLowerCase()) ? t.toLowerCase() : t);
    return { setting: normalized.length === 1 ? normalized[0] : normalized };
  }

  return {
    setting: false,
    warning: `[Security Config] Unrecognized TRUST_PROXY value "${raw}". Defaulting to false.`
  };
}

async function startServer() {
  const app = express();
  const resolvedProxy = resolveTrustProxySetting(process.env.TRUST_PROXY);
  if (resolvedProxy.warning) {
    console.warn(resolvedProxy.warning);
  }
  app.set('trust proxy', resolvedProxy.setting);
  app.use(express.json({ limit: '25mb' }));

  // Explicit Configurable Allowed-Origin CORS & Security Headers Policy
  app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (origin) {
      if (isOriginAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      } else {
        // Untrusted cross-origin request
        if (req.method === 'OPTIONS') {
          return res.status(403).json({ ok: false, error: 'CORS policy: Untrusted origin blocked.' });
        }
      }
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, Cache-Control');
    res.setHeader('Access-Control-Max-Age', '86400');

    // Standard Defense-In-Depth Security Headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (req.method === 'OPTIONS') {
      if (origin && !isOriginAllowed(origin)) {
        return res.status(403).json({ ok: false, error: 'CORS policy: Untrusted origin blocked.' });
      }
      return res.sendStatus(204);
    }
    next();
  });

  // CSRF protection & no-cache policy for API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && !isOriginAllowed(origin) && !isSameOriginRequest(req, origin)) {
        return res.status(403).json({ ok: false, error: 'CSRF policy: Untrusted origin blocked from mutating application data.' });
      }
    }
    next();
  });

  // Strict Database, Backup, Environment & Source Protection Guard (runs before Vite/static middlewares)
  app.use((req, res, next) => {
    const checkIsProtectedCandidate = (rawSegment: string): boolean => {
      const slashNorm = rawSegment.replace(/\\/g, '/');
      if (/(^|\/)\.\.(\/|$)/.test(slashNorm)) {
        return true;
      }
      const normalizedPath = path.posix.normalize(slashNorm).toLowerCase();
      const isViteInternal =
        normalizedPath.startsWith('/@vite/') ||
        normalizedPath.startsWith('/@react-refresh') ||
        normalizedPath.startsWith('/@id/') ||
        normalizedPath.startsWith('/node_modules/');
      const isFrontendSrcModule =
        normalizedPath.startsWith('/src/') && /\.(ts|tsx|js|jsx|css|mjs)$/i.test(normalizedPath);
      const isProtectedFsPath =
        normalizedPath.includes('/@fs/') && (
          normalizedPath.includes('/data/') ||
          normalizedPath.includes('/backups/') ||
          normalizedPath.includes('/snapshots/') ||
          normalizedPath.includes('/exports/') ||
          normalizedPath.includes('/tmp/') ||
          normalizedPath.includes('/temp/') ||
          normalizedPath.includes('/.env') ||
          normalizedPath.includes('cloud-ledger-db') ||
          normalizedPath.includes('/scripts/') ||
          /\/(server\.ts|vite\.config\.ts|package\.json|tsconfig\.json)(\/|$)/i.test(normalizedPath)
        );
      const isBlockedServerTs =
        /\.ts$/i.test(normalizedPath) &&
        !isViteInternal &&
        !isFrontendSrcModule;

      return (
        normalizedPath === '/data' ||
        normalizedPath.startsWith('/data/') ||
        normalizedPath === '/backups' ||
        normalizedPath.startsWith('/backups/') ||
        normalizedPath === '/snapshots' ||
        normalizedPath.startsWith('/snapshots/') ||
        normalizedPath === '/exports' ||
        normalizedPath.startsWith('/exports/') ||
        normalizedPath === '/tmp' ||
        normalizedPath.startsWith('/tmp/') ||
        normalizedPath === '/temp' ||
        normalizedPath.startsWith('/temp/') ||
        normalizedPath === '/.git' ||
        normalizedPath.startsWith('/.git/') ||
        normalizedPath === '/.aistudio' ||
        normalizedPath.startsWith('/.aistudio/') ||
        normalizedPath.includes('/.env') ||
        normalizedPath.includes('cloud-ledger-db') ||
        normalizedPath.includes('session-store') ||
        isProtectedFsPath ||
        /\.(db|sqlite|sqlite3|bak|backup|dump|sql\.gz|tmp|secret|zip|tar\.gz|tgz|pem|key|p12|pfx)$/i.test(normalizedPath) ||
        isBlockedServerTs ||
        /^\/(server\.ts|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|vite\.config\.ts|\.gitignore|metadata\.json)$/i.test(normalizedPath)
      );
    };

    const rawCandidates = [
      req.path || '/',
      (req.originalUrl || '/').split('?')[0]
    ];

    for (const initialCandidate of rawCandidates) {
      let current = initialCandidate;
      if (checkIsProtectedCandidate(current)) {
        return res.status(403).json({
          ok: false,
          error: 'Access forbidden: Database snapshots, backups, and sensitive runtime files are not publicly accessible.'
        });
      }
      // Iteratively URL-decode up to 5 passes to defeat double/multi-encoded bypasses
      for (let pass = 0; pass < 5; pass++) {
        let nextDecoded: string;
        try {
          nextDecoded = decodeURIComponent(current);
        } catch {
          return res.status(400).json({ ok: false, error: 'Malformed request path.' });
        }
        if (nextDecoded === current) break;
        current = nextDecoded;
        if (checkIsProtectedCandidate(current)) {
          return res.status(403).json({
            ok: false,
            error: 'Access forbidden: Database snapshots, backups, and sensitive runtime files are not publicly accessible.'
          });
        }
      }
    }
    next();
  });

  /* -------------------------------------------------------------------------
   * SECURE USER AUTHENTICATION API (Sign Up, Login, Session, Profile)
   * ------------------------------------------------------------------------- */

  // Sign Up / Register
  app.post('/api/auth/register', registerLimiter, (req, res) => {
    try {
      const { name, email, password, propertyRole, legal_accepted_at } = req.body || {};
      const cleanEmail = (email || '').trim().toLowerCase();
      const cleanName = (name || '').trim();
      const cleanPropertyRole = ['landlord', 'tenant', 'both'].includes(propertyRole) ? propertyRole : 'tenant';
      const cleanLegalAcceptedAt = typeof legal_accepted_at === 'string' && legal_accepted_at.trim() ? legal_accepted_at.trim() : undefined;

      if (!cleanName || !cleanEmail || !password) {
        return res.status(400).json({ ok: false, error: 'Full name, email address, and password are required.' });
      }

      const pwdCheck = validateStrongPassword(password);
      if (!pwdCheck.valid) {
        return res.status(400).json({ ok: false, error: pwdCheck.message });
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      }

      // Check if user already exists
      const existing = Object.values(db.users || {}).find(u => u.email.toLowerCase() === cleanEmail);
      if (existing) {
        // Did a primary user already add this email as a sub-user?
        // "unless if the primary user added this newly created primary as a sub user"
        if (!existing.isPrimary && existing.parentId) {
          const parent = (db.users || {})[existing.parentId];
          const salt = crypto.randomBytes(16).toString('hex');
          const passwordHash = hashPassword(password, salt);

          existing.name = cleanName || existing.name;
          existing.passwordHash = passwordHash;
          existing.salt = salt;
          existing.mustChangePassword = false;
          delete existing.temporaryPassword;
          delete existing.resetTempPasswordHash;
          delete existing.resetTempPasswordSalt;
          delete existing.resetTokenExpiresAt;
          delete existing.resetCredentialUsed;
          existing.lastLogin = new Date().toISOString();
          existing.vaultId = parent?.vaultId || 'shared-main-vault';
          if (cleanPropertyRole) existing.propertyRole = cleanPropertyRole;

          revokeUserSessions(existing.id);
          const token = createSessionToken(existing.id);
          saveDatabase(db);
          setSessionCookie(req, res, token);

          return res.status(200).json({
            ok: true,
            message: `Account activated! You are connected as a team ${existing.role.toUpperCase()} under ${parent?.name || 'Primary Admin'}'s workspace database.`,
            token,
            mustChangePassword: false,
            user: {
              id: existing.id,
              name: existing.name,
              email: existing.email,
              tier: existing.tier,
              role: existing.role,
              propertyRole: existing.propertyRole || 'tenant',
              isPrimary: false,
              parentId: existing.parentId,
              vaultId: existing.vaultId,
              mustChangePassword: false,
              ...resolveUserRbac(existing),
              createdAt: existing.createdAt
            }
          });
        }

        return res.status(409).json({ ok: false, error: 'An account with this email address already exists. Please sign in.' });
      }

      if (db.systemConfig?.featureFlags?.allowNewRegistrations === false) {
        return res.status(403).json({
          ok: false,
          error: 'New public account registrations are currently paused by the system administrator.'
        });
      }

      // Completely new primary user: create their own private, isolated database/vault!
      // "Don't relate a new create account to the same historical database let him create his own"
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(password, salt);
      const userId = 'usr_' + Date.now();
      const userVaultId = 'vault_' + userId;

      // Initialize their own isolated, empty database with zero historical records!
      db.vaults[userVaultId] = {
        vaultId: userVaultId,
        revision: 0,
        updatedAt: new Date().toISOString(),
        transactions: [], // 100% clean slate
        accounts: [], // Clean slate
        accountTransfers: [],
        budgetLimits: { income: 0, expense: 0 },
        stockData: [],
        pharmacyData: [],
        spareParts: [],
        hiddenItems: [],
        vehicles: [],
        fuels: [],
        maint: [],
        rentalProperties: [],
        rentalContracts: []
      };

      const user: UserRecord = {
        id: userId,
        name: cleanName,
        email: cleanEmail,
        passwordHash,
        salt,
        tier: 'Free Tier',
        role: 'owner',
        isPrimary: true,
        vaultId: userVaultId,
        propertyRole: cleanPropertyRole,
        mustChangePassword: false,
        ...(cleanLegalAcceptedAt ? { legal_accepted_at: cleanLegalAcceptedAt } : {}),
        createdAt: new Date().toISOString(),
        lastLogin: new Date().toISOString()
      };

      if (!db.users) db.users = {};
      if (!db.tokens) db.tokens = {};

      db.users[userId] = user;

      // Generate session token
      const token = createSessionToken(userId);

      saveDatabase(db);
      setSessionCookie(req, res, token);

      res.status(201).json({
        ok: true,
        message: 'Account created! Your own private, isolated workspace is ready.',
        token,
        mustChangePassword: false,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.role,
          propertyRole: user.propertyRole || 'tenant',
          isPrimary: user.isPrimary,
          vaultId: user.vaultId,
          mustChangePassword: false,
          ...(user.legal_accepted_at ? { legal_accepted_at: user.legal_accepted_at } : {}),
          ...resolveUserRbac(user),
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      console.error('[Auth Register Error]', err);
      res.status(500).json({ ok: false, error: 'Registration failed: ' + err.message });
    }
  });

  // Login (Protected with Rate Limiter & Expiring Tokens)
  app.post('/api/auth/login', loginLimiter, (req, res) => {
    try {
      const { email, password } = req.body || {};
      const cleanEmail = (email || '').trim().toLowerCase();

      if (!cleanEmail || !password) {
        return res.status(400).json({ ok: false, error: 'Email and password are required.' });
      }

      const user = Object.values(db.users || {}).find(u => u.email.toLowerCase() === cleanEmail);
      if (!user) {
        return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
      }
      if (user.isDemo && !isDemoModeEnabled()) {
        return res.status(403).json({ ok: false, error: 'Demo access is disabled in this environment.' });
      }

      // Check if account is temporarily locked
      if (user.lockoutUntil && Date.now() < user.lockoutUntil) {
        const remainingMinutes = Math.ceil((user.lockoutUntil - Date.now()) / (60 * 1000));
        return res.status(423).json({
          ok: false,
          error: `Account is temporarily locked due to consecutive failed login attempts. Please try again in ${remainingMinutes} minute(s) or reset your password.`
        });
      }

      let isValid = verifyPassword(password, user.salt, user.passwordHash);
      let usedTempResetCredential = false;

      if (
        !isValid &&
        user.resetTempPasswordHash &&
        user.resetTempPasswordSalt &&
        user.resetCredentialUsed !== true &&
        typeof user.resetTokenExpiresAt === 'number' &&
        Number.isFinite(user.resetTokenExpiresAt) &&
        user.resetTokenExpiresAt > 0 &&
        Date.now() <= user.resetTokenExpiresAt
      ) {
        if (verifyPassword(password, user.resetTempPasswordSalt, user.resetTempPasswordHash)) {
          isValid = true;
          usedTempResetCredential = true;
        }
      }

      if (!isValid) {
        user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
        if (user.failedLoginAttempts >= 5) {
          user.lockoutUntil = Date.now() + 15 * 60 * 1000; // 15 minutes lockout
          saveDatabase(db);
          return res.status(423).json({
            ok: false,
            error: 'Account has been temporarily locked for 15 minutes due to 5 consecutive failed login attempts.'
          });
        }
        saveDatabase(db);
        return res.status(401).json({ ok: false, error: 'Invalid email or password.' });
      }

      if (usedTempResetCredential && user.resetTempPasswordHash && user.resetTempPasswordSalt) {
        revokeUserSessions(user.id);
        user.passwordHash = user.resetTempPasswordHash;
        user.salt = user.resetTempPasswordSalt;
        user.mustChangePassword = true;
        user.resetCredentialUsed = true;
        delete user.resetTempPasswordHash;
        delete user.resetTempPasswordSalt;
        delete user.resetTokenExpiresAt;
      }

      if (user.status === 'suspended') {
        return res.status(403).json({
          ok: false,
          error: 'This account has been suspended by an administrator. Please contact your workspace administrator.'
        });
      }

      const isMasterAccount = !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin');
      const maint = db.systemConfig?.maintenanceMode;
      if (maint?.enabled && !(maint.allowAdminBypass !== false && isMasterAccount)) {
        return res.status(503).json({
          ok: false,
          maintenance: true,
          error: maint.message || 'Forecaster Pro is currently undergoing scheduled maintenance. Please try again shortly.'
        });
      }

      // Successful login resets lockout counters
      user.failedLoginAttempts = 0;
      delete user.lockoutUntil;

      // Ensure user has vaultId assigned
      if (!user.vaultId) {
        if (user.parentId) {
          const parent = (db.users || {})[user.parentId];
          user.vaultId = parent?.vaultId || 'shared-main-vault';
        } else if (!user.isDemo && (user.isMainAdmin || user.role === 'main_admin')) {
          user.vaultId = 'shared-main-vault';
        } else {
          user.vaultId = user.isDemo ? 'demo-showcase-vault' : 'vault_' + user.id;
        }
      }

      // Ensure that vault exists in db.vaults
      if (!db.vaults[user.vaultId]) {
        db.vaults[user.vaultId] = {
          vaultId: user.vaultId,
          updatedAt: new Date().toISOString(),
          transactions: [],
          accounts: [],
          accountTransfers: []
        };
      }

      user.lastLogin = new Date().toISOString();

      const token = createSessionToken(user.id);

      saveDatabase(db);
      setSessionCookie(req, res, token);

      res.json({
        ok: true,
        message: 'Logged in successfully!',
        token,
        mustChangePassword: !!user.mustChangePassword,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.isDemo && (user.role === 'owner' || user.role === 'main_admin') ? 'manager' : (user.role || (user.isPrimary ? 'owner' : 'member')),
          propertyRole: user.propertyRole || 'tenant',
          avatarUrl: user.avatarUrl || '',
          isPrimary: user.isDemo ? false : !!user.isPrimary,
          isMainAdmin: !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin'),
          isDemo: !!user.isDemo,
          parentId: user.parentId,
          vaultId: user.vaultId,
          mustChangePassword: !!user.mustChangePassword,
          ...resolveUserRbac(user),
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      console.error('[Auth Login Error]', err);
      res.status(500).json({ ok: false, error: 'Login failed: ' + err.message });
    }
  });

  // Dedicated 1-Click Interactive Demo Login for Landing Page Visitors (Requires ENABLE_DEMO_MODE=true)
  app.post('/api/auth/demo-login', demoLoginLimiter, (req, res) => {
    try {
      if (!isDemoModeEnabled()) {
        return res.status(403).json({ ok: false, error: 'Interactive demo access is disabled in this environment.' });
      }

      const users = db.users || {};
      const configuredDemoEmail = (process.env.DEMO_USER_EMAIL || 'demo@forecasterpro.com').trim().toLowerCase();
      const matchedByEmail = Object.values(users).find(u => u.isDemo && u.email.toLowerCase() === configuredDemoEmail);
      const fallbackDemo = users['usr_demo_showcase'];
      const demoUser = matchedByEmail || (fallbackDemo?.isDemo ? fallbackDemo : undefined);

      if (!demoUser || !demoUser.isDemo || demoUser.status === 'suspended') {
        return res.status(403).json({ ok: false, error: 'Demo showcase user is not enabled.' });
      }

      if (!db.tokens) db.tokens = {};
      const token = createSessionToken(demoUser.id, TOKEN_TTL_MS);

      demoUser.lastLogin = new Date().toISOString();
      saveDatabase(db);
      setSessionCookie(req, res, token);

      const rawDemoVault = db.vaults['demo-showcase-vault'] || null;
      const demoVault = rawDemoVault ? {
        ...rawDemoVault,
        stock: rawDemoVault.stockData || (rawDemoVault as any).stock || [],
        stockData: rawDemoVault.stockData || (rawDemoVault as any).stock || [],
        pharmacy: rawDemoVault.pharmacyData || (rawDemoVault as any).pharmacy || [],
        pharmacyData: rawDemoVault.pharmacyData || (rawDemoVault as any).pharmacy || []
      } : null;

      res.json({
        ok: true,
        message: 'Demo account activated! Welcome to the interactive demo showcase with preloaded fleet & ledger data.',
        token,
        mustChangePassword: false,
        user: {
          id: demoUser.id,
          name: demoUser.name,
          email: demoUser.email,
          tier: demoUser.tier,
          role: demoUser.role === 'owner' || demoUser.role === 'main_admin' ? 'manager' : demoUser.role,
          propertyRole: 'both',
          avatarUrl: demoUser.avatarUrl || '',
          isPrimary: false,
          isMainAdmin: false,
          isDemo: true,
          vaultId: 'demo-showcase-vault',
          mustChangePassword: false,
          ...resolveUserRbac(demoUser),
          createdAt: demoUser.createdAt
        },
        demoVault
      });
    } catch (err: any) {
      console.error('[Demo Login Error]', err);
      res.status(500).json({ ok: false, error: 'Demo login failed: ' + err.message });
    }
  });

  // Request Password Reset (Unauthenticated endpoint: non-enumerating, time-limited single-use
  // hashed recovery credential + SMTP/API dispatch; NEVER discloses recovery credentials in HTTP response)
  app.post('/api/auth/forgot-password', passwordResetLimiter, async (req, res) => {
    try {
      const { email } = req.body || {};
      const cleanEmail = (email || '').trim().toLowerCase();

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      }

      const emailConfigured = isEmailTransportConfigured();
      const genericResponse = {
        ok: true,
        emailConfigured,
        message: emailConfigured
          ? 'If an account is registered with that email address, single-use recovery instructions have been dispatched to your inbox (valid for 15 minutes).'
          : 'No outbound email protocol (SMTP or Resend API) is configured on this server yet, so recovery emails cannot be sent externally. Configure SMTP_HOST/SMTP_USER/SMTP_PASS (or RESEND_API_KEY) and try again.'
      };

      const user = Object.values(db.users || {}).find(u => u.email.toLowerCase() === cleanEmail);
      if (!user || user.isDemo) {
        return res.json(genericResponse);
      }

      const tempPass = generateTemporaryPassword();
      const resetSalt = crypto.randomBytes(16).toString('hex');
      user.resetTempPasswordHash = hashPassword(tempPass, resetSalt);
      user.resetTempPasswordSalt = resetSalt;
      user.resetTokenExpiresAt = Date.now() + 15 * 60 * 1000; // 15 Minutes Expiration
      user.resetCredentialUsed = false;
      delete user.temporaryPassword;

      const subject = 'Forecaster Pro - Password Reset Verification Code';
      const outboundTextBody =
        `Hello ${user.name},\n\n` +
        `A password reset was requested for your Forecaster Pro account (${user.email}).\n\n` +
        `Your single-use recovery code is: ${tempPass}\n` +
        `This code expires in 15 minutes and can only be used once.\n\n` +
        `If you did not request this reset, you can safely ignore this message.\n\n` +
        `Best regards,\nForecaster Pro Security Team`;
      const outboundHtmlBody =
        `<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">` +
        `<h2 style="margin-top:0;color:#0f172a;">Password Reset Requested</h2>` +
        `<p>Hello ${user.name},</p>` +
        `<p>A single-use recovery code was requested for your Forecaster Pro account (<strong>${user.email}</strong>).</p>` +
        `<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:16px;margin:16px 0;text-align:center;">` +
        `<div style="font-size:12px;color:#64748b;text-transform:uppercase;margin-bottom:6px;">Single-Use Recovery Code (15 Min TTL)</div>` +
        `<code style="font-size:20px;font-weight:800;letter-spacing:1px;color:#1d4ed8;">${tempPass}</code>` +
        `</div>` +
        `<p style="font-size:12px;color:#64748b;">If you did not request this reset, please ignore this email.</p>` +
        `</div>`;

      const dispatchResult = await dispatchOutboundEmail({
        to: user.email,
        subject,
        text: outboundTextBody,
        html: outboundHtmlBody
      });

      if (!emailConfigured) {
        console.warn('[Email] Password reset credential generated, but outbound email delivery skipped because SMTP / RESEND_API_KEY is not configured.');
      }

      const emailRecord: OutboxEmail = {
        id: 'mail_reset_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        to: user.email,
        toName: user.name,
        subject,
        body: outboundTextBody.replace(tempPass, '[REDACTED_ON_STORAGE]'),
        htmlBody: outboundHtmlBody.replace(tempPass, '[REDACTED_ON_STORAGE]'),
        sentAt: new Date().toISOString(),
        status: dispatchResult.status,
        metadata: {
          userId: user.id,
          role: user.role,
          senderId: 'system_security',
          senderEmail: 'security@forecasterpro.local'
        }
      };

      if (!db.outbox) db.outbox = [];
      db.outbox.unshift(emailRecord);

      logAdminAction(
        user.email,
        'PASSWORD_RESET_REQUESTED',
        'security',
        `Single-use password reset credential generated (15m TTL; Email transport: ${dispatchResult.provider}, status: ${dispatchResult.status})`
      );

      saveDatabase(db);

      return res.json(genericResponse);
    } catch (err: any) {
      console.error('[Forgot Password Error]', err);
      res.status(500).json({ ok: false, error: 'Password reset request failed.' });
    }
  });

  // Direct Reset Password Endpoint (Requires valid, non-expired, single-use reset credential)
  app.post('/api/auth/reset-password', passwordResetLimiter, (req, res) => {
    try {
      const { email, temporaryPassword, newPassword } = req.body || {};
      const cleanEmail = (email || '').trim().toLowerCase();

      if (!cleanEmail || !temporaryPassword || !newPassword) {
        return res.status(400).json({ ok: false, error: 'Email, recovery credential, and new password are required.' });
      }

      const pwdCheck = validateStrongPassword(newPassword);
      if (!pwdCheck.valid) {
        return res.status(400).json({ ok: false, error: pwdCheck.message });
      }

      const user = Object.values(db.users || {}).find(u => u.email.toLowerCase() === cleanEmail);
      if (!user) {
        return res.status(400).json({ ok: false, error: 'Invalid or expired password reset credential.' });
      }

      if (
        user.resetTokenExpiresAt === undefined ||
        user.resetTokenExpiresAt === null ||
        typeof user.resetTokenExpiresAt !== 'number' ||
        !Number.isFinite(user.resetTokenExpiresAt) ||
        user.resetTokenExpiresAt <= 0 ||
        Date.now() > user.resetTokenExpiresAt
      ) {
        return res.status(400).json({ ok: false, error: 'Reset credential is missing, invalid, or has expired. Please request a new reset.' });
      }

      if (
        user.resetCredentialUsed === true ||
        !user.resetTempPasswordHash ||
        !user.resetTempPasswordSalt
      ) {
        return res.status(400).json({ ok: false, error: 'Reset credential has already been used or is invalid.' });
      }

      const isValid = verifyPassword(temporaryPassword, user.resetTempPasswordSalt, user.resetTempPasswordHash);
      if (!isValid) {
        return res.status(400).json({ ok: false, error: 'Invalid or expired password reset credential.' });
      }

      // Single-use enforcement: invalidate reset credential immediately and revoke all prior sessions
      revokeUserSessions(user.id);
      delete user.resetTempPasswordHash;
      delete user.resetTempPasswordSalt;
      delete user.resetTokenExpiresAt;
      delete user.temporaryPassword;
      user.resetCredentialUsed = true;

      const newSalt = crypto.randomBytes(16).toString('hex');
      user.passwordHash = hashPassword(newPassword, newSalt);
      user.salt = newSalt;
      user.mustChangePassword = false;
      user.failedLoginAttempts = 0;
      delete user.lockoutUntil;
      user.lastLogin = new Date().toISOString();

      const token = createSessionToken(user.id);

      logAdminAction(user.email, 'PASSWORD_RESET_COMPLETED', 'security', `Password successfully reset (single-use credential consumed; prior sessions revoked)`);

      saveDatabase(db);
      setSessionCookie(req, res, token);

      const isMaster = !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin');
      res.json({
        ok: true,
        message: 'Password successfully reset! You are now logged in.',
        token,
        mustChangePassword: false,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.role || (user.isPrimary ? 'owner' : 'member'),
          isPrimary: !!user.isPrimary,
          isMainAdmin: isMaster,
          parentId: user.parentId,
          vaultId: user.vaultId,
          mustChangePassword: false,
          ...resolveUserRbac(user),
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      console.error('[Reset Password Error]', err);
      res.status(500).json({ ok: false, error: 'Password reset failed.' });
    }
  });

  // Bridge an active Bearer session into an HttpOnly same-origin session cookie
  app.post('/api/auth/establish-session-cookie', (req, res) => {
    const token = extractRequestToken(req);
    const user = token ? resolveTokenUser(token) : null;
    if (!user || !token) {
      return res.status(401).json({ ok: false, error: 'Not authenticated' });
    }
    setSessionCookie(req, res, token);
    res.json({ ok: true });
  });

  // Get current user session (local opaque token OR verified Supabase Bearer JWT)
  app.get('/api/auth/me', async (req, res) => {
    try {
      const token = extractRequestToken(req);
      if (!token) {
        return res.status(401).json({ ok: false, error: 'Not authenticated' });
      }

      const user = resolveTokenUser(token);
      if (user) {
        if (!user.vaultId) {
          if (user.parentId) {
            const parent = (db.users || {})[user.parentId];
            user.vaultId = parent?.vaultId || 'shared-main-vault';
          } else if (user.isMainAdmin || user.role === 'main_admin') {
            user.vaultId = 'shared-main-vault';
          } else {
            user.vaultId = 'vault_' + user.id;
          }
        }

        const isMaster = !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin');
        return res.json({
          ok: true,
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            tier: user.tier,
            role: user.isDemo && (user.role === 'owner' || user.role === 'main_admin') ? 'manager' : (user.role || (user.isPrimary ? 'owner' : 'member')),
            propertyRole: user.propertyRole || 'tenant',
            avatarUrl: user.avatarUrl || '',
            isPrimary: user.isDemo ? false : !!user.isPrimary,
            isMainAdmin: isMaster,
            isDemo: !!user.isDemo,
            parentId: user.parentId,
            vaultId: user.vaultId,
            mustChangePassword: !!user.mustChangePassword,
            ...resolveUserRbac(user),
            createdAt: user.createdAt,
            lastLogin: user.lastLogin
          }
        });
      }

      // Verify Supabase Bearer JWT and query RPCs + organization_members fail-closed
      const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } }
      });
      const { data: authData, error: authError } = await sb.auth.getUser(token);
      const sbUser = authData?.user;
      if (authError || !sbUser) {
        return res.status(401).json({ ok: false, error: 'Not authenticated' });
      }

      const [superRes, appRes, profileRes] = await Promise.all([
        sb.rpc('is_super_admin'),
        sb.rpc('is_app_admin'),
        sb
          .from('profiles')
          .select('id, email, full_name, organization_id, subscription_tier, property_role, avatar_url')
          .eq('id', sbUser.id)
          .maybeSingle()
      ]);

      const isSuperAdmin = !superRes.error && superRes.data === true;
      const isAppAdmin = !appRes.error && appRes.data === true;
      const platformRole: 'super_admin' | 'app_admin' | null = isSuperAdmin
        ? 'super_admin'
        : isAppAdmin
          ? 'app_admin'
          : null;

      const profile = (!profileRes.error ? profileRes.data : null) as Record<string, any> | null;
      const activeOrgId = profile?.organization_id ? String(profile.organization_id).trim() : null;

      let workspaceRole: 'owner' | 'manager' | 'contributor' | 'member' | 'viewer' | null = null;
      let hasWorkspaceMembership = false;
      let workspaceName: string | null = null;

      if (activeOrgId) {
        const { data: memberRow, error: memberErr } = await sb
          .from('organization_members')
          .select('organization_id, role')
          .eq('user_id', sbUser.id)
          .eq('organization_id', activeOrgId)
          .maybeSingle();

        const normalizedMemberRole = normalizeVerifiedWorkspaceRole(memberRow?.role);
        if (!memberErr && memberRow && normalizedMemberRole) {
          workspaceRole = normalizedMemberRole;
          hasWorkspaceMembership = true;
          const { data: orgRow } = await sb
            .from('organizations')
            .select('name')
            .eq('id', activeOrgId)
            .maybeSingle();
          workspaceName = orgRow?.name ? String(orgRow.name) : null;
        }
      }

      const organizationId = hasWorkspaceMembership ? activeOrgId : null;
      const vaultId = organizationId ? `org_${organizationId.toLowerCase()}` : undefined;
      const resolvedTier = isSuperAdmin
        ? 'Enterprise Tier'
        : String(profile?.subscription_tier || 'Free Tier').trim() || 'Free Tier';

      const privSet = new Set<PropertyPrivilege>();
      if (workspaceRole === 'owner') {
        privSet.add('receipt:create');
        privSet.add('receipt:dispatch');
        privSet.add('receipt:edit_data');
        privSet.add('template:customize');
        privSet.add('admin:manage_roles');
        privSet.add('audit:view');
      } else if (workspaceRole === 'manager') {
        privSet.add('receipt:create');
        privSet.add('receipt:dispatch');
        privSet.add('receipt:edit_data');
        privSet.add('template:customize');
        privSet.add('audit:view');
      } else if (workspaceRole === 'contributor' || workspaceRole === 'member') {
        privSet.add('receipt:create');
        privSet.add('receipt:dispatch');
      }
      if (isSuperAdmin || isAppAdmin) {
        privSet.add('admin:manage_roles');
        privSet.add('audit:view');
      }

      const roles: string[] = [];
      if (isSuperAdmin) roles.push('Super Admin');
      else if (isAppAdmin) roles.push('App Admin');
      if (workspaceRole) {
        roles.push(
          workspaceRole === 'owner'
            ? 'Workspace Owner'
            : workspaceRole === 'manager'
              ? 'Workspace Manager'
              : workspaceRole === 'contributor' || workspaceRole === 'member'
                ? 'Workspace Contributor'
                : 'Workspace Viewer'
        );
      } else if (!isSuperAdmin && !isAppAdmin) {
        roles.push('No Workspace Membership');
      }

      const effectiveRole = workspaceRole || platformRole || 'viewer';

      return res.json({
        ok: true,
        user: {
          id: sbUser.id,
          name: String(
            profile?.full_name ||
              (sbUser.user_metadata as any)?.full_name ||
              sbUser.email?.split('@')[0] ||
              'User'
          ),
          email: String(profile?.email || sbUser.email || ''),
          tier: resolvedTier,
          subscription_tier: resolvedTier,
          role: effectiveRole,
          supabaseRole: workspaceRole || platformRole || 'viewer',
          platformRole,
          workspaceRole,
          workspaceName,
          hasWorkspaceMembership,
          organizationId,
          authProvider: 'supabase',
          propertyRole: profile?.property_role || 'tenant',
          avatarUrl: profile?.avatar_url || '',
          isPrimary: workspaceRole === 'owner',
          isMainAdmin: isSuperAdmin,
          isSuperAdmin,
          isAppAdmin,
          isAdmin: isSuperAdmin || isAppAdmin,
          isDemo: false,
          vaultId,
          roles,
          responsibilities: [
            ...(isSuperAdmin || isAppAdmin ? ['Platform Governance (Separated from Workspace Data)'] : []),
            ...(workspaceRole
              ? [workspaceRole === 'viewer' ? 'Read-Only Portfolio Oversight' : 'Verified Workspace Member Governance']
              : ['No Active Organization Membership'])
          ],
          privileges: Array.from(privSet)
        }
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  /* -------------------------------------------------------------------------
   * SUB-USERS & TEAM ROLES MANAGEMENT (Primary User Only)
   * Roles: Manager, Member, Viewer with specific workspace privileges.
   * Dispatches automatic email invitation with temporary password.
   * ------------------------------------------------------------------------- */

  // List all sub-users for the primary user
  app.get('/api/auth/sub-users', (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const caller = resolveTokenUser(token);

      if (!caller) {
        return res.status(401).json({ ok: false, error: 'Session expired or not authenticated.' });
      }

      if (!caller.isPrimary && caller.role !== 'owner' && caller.role !== 'manager' && caller.role !== 'main_admin') {
        return res.status(403).json({ ok: false, error: 'Access denied: Only account owners and managers are authorized to view team members.' });
      }

      // Strict organization scoping: users created by this primary account or in same org
      const ownerId = caller.isPrimary ? caller.id : (caller.parentId || caller.id);
      const subUsers = Object.values(db.users || {})
        .filter(u => caller.role === 'main_admin' ? (!u.isPrimary) : (u.parentId === ownerId))
        .map(u => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          isPrimary: false,
          mustChangePassword: !!u.mustChangePassword,
          createdAt: u.createdAt,
          lastLogin: u.lastLogin
        }));

      res.json({ ok: true, subUsers });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Create a new sub-user (Primary User only) with manager, member, or viewer role
  app.post('/api/auth/sub-users', (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const caller = resolveTokenUser(token);

      if (!caller) {
        return res.status(401).json({ ok: false, error: 'Session expired or not authenticated.' });
      }

      if (caller.isDemo || (!caller.isPrimary && caller.role !== 'owner' && caller.role !== 'main_admin')) {
        return res.status(403).json({ ok: false, error: 'Access denied: Only account owners are authorized to create sub-users.' });
      }

      const { name, email, role } = req.body || {};
      const cleanName = (name || '').trim();
      const cleanEmail = (email || '').trim().toLowerCase();
      const validRoles: UserRole[] = ['manager', 'member', 'viewer'];
      const targetRole: UserRole = validRoles.includes(role) ? role : 'member';

      if (!cleanName || !cleanEmail) {
        return res.status(400).json({ ok: false, error: 'Full name and email address are required.' });
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
      }

      const existing = Object.values(db.users || {}).find(u => u.email.toLowerCase() === cleanEmail);
      if (existing) {
        return res.status(409).json({ ok: false, error: 'An account with this email address already exists.' });
      }

      const tempPass = generateTemporaryPassword();
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(tempPass, salt);
      const subUserId = 'usr_sub_' + Date.now();

      const subUser: UserRecord = {
        id: subUserId,
        name: cleanName,
        email: cleanEmail,
        passwordHash,
        salt,
        tier: caller.tier || 'Pro Household',
        role: targetRole,
        isPrimary: false,
        parentId: caller.id,
        vaultId: caller.vaultId || 'vault_' + caller.id,
        mustChangePassword: true,
        resetTokenExpiresAt: Date.now() + 15 * 60 * 1000,
        createdAt: new Date().toISOString(),
        lastLogin: ''
      };

      if (!db.users) db.users = {};
      db.users[subUserId] = subUser;

      // Automatically dispatch email notification to the sub-user
      const emailRecord = sendSubUserWelcomeEmail(subUser, tempPass, caller);

      saveDatabase(db);

      res.status(201).json({
        ok: true,
        message: `Sub-user created successfully! An automated invitation email with their temporary password was dispatched to ${cleanEmail}.`,
        subUser: {
          id: subUser.id,
          name: subUser.name,
          email: subUser.email,
          role: subUser.role,
          isPrimary: false,
          parentId: subUser.parentId,
          vaultId: subUser.vaultId,
          mustChangePassword: true,
          createdAt: subUser.createdAt
        },
        temporaryPassword: tempPass,
        email: emailRecord
      });
    } catch (err: any) {
      console.error('[Create Sub-User Error]', err);
      res.status(500).json({ ok: false, error: 'Failed to create sub-user: ' + err.message });
    }
  });

  // Delete / Revoke sub-user
  app.delete('/api/auth/sub-users/:id', (req, res) => {
    try {
      const caller = getAuthenticatedUser(req, res);
      if (!caller) return;

      if (caller.isDemo || (!caller.isPrimary && caller.role !== 'owner' && caller.role !== 'main_admin')) {
        return res.status(403).json({ ok: false, error: 'Access denied: Demo accounts and non-owners cannot remove sub-users.' });
      }

      const subUserId = req.params.id;
      const targetUser = (db.users || {})[subUserId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'Sub-user not found' });
      }

      // Enforce organization boundary: caller can only delete their own sub-users unless main_admin
      if (caller.role !== 'main_admin' && targetUser.parentId !== caller.id) {
        return res.status(403).json({ ok: false, error: 'Access denied: You cannot delete users from another organization.' });
      }

      if (targetUser.isPrimary || targetUser.role === 'owner') {
        return res.status(400).json({ ok: false, error: 'Cannot remove primary owner account.' });
      }

      // Invalidate all active sessions for this sub-user
      revokeUserSessions(subUserId);

      if (db.users) {
        delete db.users[subUserId];
      }

      saveDatabase(db);
      res.json({ ok: true, message: `Sub-user ${targetUser.name} removed successfully.` });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  /**
   * Resend sub-user invitation email with a newly generated single-use temporary password.
   *
   * Credential disclosure policy:
   * - Unlike `/api/auth/forgot-password` (which is unauthenticated and MUST NEVER return
   *   a recovery credential in its HTTP response), this endpoint is strictly authenticated and
   *   restricted to the authorized parent workspace `owner` (or `main_admin`) for provisioning
   *   onboarding credentials to their own organization's sub-users.
   * - Returning `temporaryPassword` here intentionally supports the authenticated Team Management
   *   UI handoff workflow, while stored outbox records still redact the plaintext password.
   */
  app.post('/api/auth/sub-users/:id/resend-email', (req, res) => {
    try {
      const caller = getAuthenticatedUser(req, res);
      if (!caller) return;

      if (caller.isDemo || (!caller.isPrimary && caller.role !== 'owner' && caller.role !== 'main_admin')) {
        return res.status(403).json({ ok: false, error: 'Only the primary user can resend sub-user credentials.' });
      }

      const subUserId = req.params.id;
      const targetUser = (db.users || {})[subUserId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'Sub-user not found' });
      }

      // Enforce organization boundary: caller can only modify their own sub-users unless main_admin
      if (caller.role !== 'main_admin' && targetUser.parentId !== caller.id) {
        return res.status(403).json({ ok: false, error: 'Access denied: You cannot modify users from another organization.' });
      }

      // Invalidate existing sessions for this sub-user before resetting credentials
      revokeUserSessions(targetUser.id);

      const newTempPass = generateTemporaryPassword();
      const salt = crypto.randomBytes(16).toString('hex');
      targetUser.passwordHash = hashPassword(newTempPass, salt);
      targetUser.salt = salt;
      targetUser.mustChangePassword = true;
      targetUser.resetTokenExpiresAt = Date.now() + 15 * 60 * 1000;

      const emailRecord = sendSubUserWelcomeEmail(targetUser, newTempPass, caller);
      saveDatabase(db);

      res.json({
        ok: true,
        message: `Welcome email re-sent to ${targetUser.email} with new temporary password.`,
        temporaryPassword: newTempPass,
        email: emailRecord
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // First-Login / Mandatory Password Change endpoint (Strictly Authenticated)
  app.post('/api/auth/change-password', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      const { currentPassword, newPassword } = req.body || {};

      const pwdCheck = validateStrongPassword(newPassword);
      if (!pwdCheck.valid) {
        return res.status(400).json({ ok: false, error: pwdCheck.message });
      }

      if (!currentPassword) {
        return res.status(400).json({ ok: false, error: 'Current password is required.' });
      }

      const isValid = verifyPassword(currentPassword, user.salt, user.passwordHash);
      if (!isValid) {
        return res.status(400).json({ ok: false, error: 'Current password does not match.' });
      }

      // Revoke all prior active sessions across all devices for this user
      revokeUserSessions(user.id);

      const newSalt = crypto.randomBytes(16).toString('hex');
      user.passwordHash = hashPassword(newPassword, newSalt);
      user.salt = newSalt;
      user.mustChangePassword = false;
      delete user.temporaryPassword;
      delete user.resetTempPasswordHash;
      delete user.resetTempPasswordSalt;
      delete user.resetTokenExpiresAt;
      user.resetCredentialUsed = true;
      user.failedLoginAttempts = 0;
      delete user.lockoutUntil;
      user.lastLogin = new Date().toISOString();

      // Issue single fresh session token
      const newToken = createSessionToken(user.id);

      logAdminAction(user.email, 'PASSWORD_CHANGED', 'security', `Password successfully changed by user ${user.email}`);

      saveDatabase(db);

      res.json({
        ok: true,
        message: 'Password successfully changed! You now have permanent access.',
        token: newToken,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.isDemo && (user.role === 'owner' || user.role === 'main_admin') ? 'manager' : (user.role || (user.isPrimary ? 'owner' : 'member')),
          isPrimary: user.isDemo ? false : !!user.isPrimary,
          isMainAdmin: !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin'),
          vaultId: user.vaultId,
          mustChangePassword: false,
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Emergency bulk session revocation endpoint (Requires Master Admin or Workspace Owner)
  app.post('/api/auth/revoke-all-sessions', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      if (user.isDemo) {
        return res.status(403).json({ ok: false, error: 'Access forbidden: Demo accounts cannot revoke sessions.' });
      }

      if (!user.isMainAdmin && user.role !== 'owner' && user.role !== 'main_admin' && !user.isPrimary) {
        return res.status(403).json({ ok: false, error: 'Access forbidden: Only workspace owners or administrators can perform session revocation.' });
      }

      const scope = req.body?.scope || 'organization'; // 'all' (main admin only) or 'organization'
      let revokedCount = 0;

      if (scope === 'all' && (user.isMainAdmin || user.role === 'main_admin')) {
        revokedCount = Object.keys(db.tokens || {}).length;
        db.tokens = {};
      } else {
        // Revoke all tokens belonging to this user or users in their organization
        const orgUserIds = new Set(
          Object.values(db.users || {})
            .filter(u => u.id === user.id || u.parentId === user.id || u.vaultId === user.vaultId)
            .map(u => u.id)
        );
        Object.entries(db.tokens || {}).forEach(([tokenKey, record]) => {
          const recUserId = typeof record === 'string' ? record : record.userId;
          if (orgUserIds.has(recUserId)) {
            delete (db.tokens as any)[tokenKey];
            revokedCount++;
          }
        });
      }

      saveDatabase(db);
      res.json({
        ok: true,
        message: `Successfully revoked ${revokedCount} active session(s). Affected users must sign in again with fresh credentials.`,
        revokedCount
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // View Sent Emails Outbox (Strictly Scoped to Organization & Redacted)
  app.get('/api/emails/outbox', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      const isMaster = !!user.isMainAdmin || user.role === 'main_admin';
      const allOutbox = db.outbox || [];

      // Filter: Master admin sees system outbox; regular users only see emails sent by them or addressed to their account
      const filtered = isMaster
        ? allOutbox
        : allOutbox.filter(item => item.metadata?.senderId === user.id || item.to.toLowerCase() === user.email.toLowerCase());

      // Redact temporary passwords in returned email payloads to prevent credential leakage
      const safeOutbox = filtered.map(item => ({
        ...item,
        metadata: {
          ...item.metadata,
          temporaryPassword: undefined
        }
      }));

      res.json({ ok: true, outbox: safeOutbox });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Logout (Invalidates server-side session token immediately; optional allSessions revokes all user sessions)
  app.post('/api/auth/logout', (req, res) => {
    try {
      const token = extractRequestToken(req);
      const allSessions = req.body?.allSessions === true;

      if (token && db.tokens && db.tokens[token]) {
        const entry: any = db.tokens[token];
        const userId = typeof entry === 'string' ? entry : entry?.userId;
        delete db.tokens[token];
        if (allSessions && userId) {
          revokeUserSessions(userId);
        }
        saveDatabase(db);
      }

      clearSessionCookie(req, res);
      res.json({ ok: true, message: 'Logged out successfully' });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Get profile (Strictly Authenticated)
  app.get('/api/auth/profile', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      res.json({
        ok: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.isDemo && (user.role === 'owner' || user.role === 'main_admin') ? 'manager' : user.role,
          propertyRole: user.propertyRole || 'tenant',
          avatarUrl: user.avatarUrl || '',
          ...(user.personalRentalId ? { personalRentalId: user.personalRentalId } : {}),
          isPrimary: user.isDemo ? false : !!user.isPrimary,
          isMainAdmin: !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin'),
          isDemo: !!user.isDemo,
          parentId: user.parentId,
          vaultId: user.vaultId,
          mustChangePassword: !!user.mustChangePassword,
          ...resolveUserRbac(user),
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Update profile (Strictly Authenticated)
  app.put('/api/auth/profile', (req, res) => {
    try {
      const user = getAuthenticatedUser(req, res);
      if (!user) return;

      const { name, tier, propertyRole, avatarUrl, personalRentalId } = req.body || {};

      if (name && typeof name === 'string') user.name = name.trim();
      if (tier && typeof tier === 'string') user.tier = tier.trim();
      if (['landlord', 'tenant', 'both'].includes(propertyRole)) {
        user.propertyRole = propertyRole;
      }
      if (personalRentalId && typeof personalRentalId === 'object' && !Array.isArray(personalRentalId)) {
        const s = (v: unknown, max = 140) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) : '');
        user.personalRentalId = {
          nameAR: s(personalRentalId.nameAR, 140),
          nameEN: s(personalRentalId.nameEN, 120),
          nationalId: s(personalRentalId.nationalId, 30),
          idIssuePlace: s(personalRentalId.idIssuePlace, 100),
          nationalityAR: s(personalRentalId.nationalityAR, 60),
          religionAR: s(personalRentalId.religionAR, 60),
          addressAR: s(personalRentalId.addressAR, 240),
          instapayPhone: s(personalRentalId.instapayPhone, 40),
          contactPhone: s(personalRentalId.contactPhone, 40),
          contactEmail: s(personalRentalId.contactEmail, 120),
          updatedAt: new Date().toISOString()
        };
      }
      if (typeof avatarUrl === 'string') {
        const trimmedAvatar = avatarUrl.trim();
        const isSafePreset = /^preset:avatar_(purple|emerald|amber|cyan)$/.test(trimmedAvatar);
        const isSafeDataImage =
          /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmedAvatar) &&
          trimmedAvatar.length <= 512 * 1024;
        if (trimmedAvatar !== '' && !isSafePreset && !isSafeDataImage) {
          return res.status(400).json({
            ok: false,
            error: 'Invalid avatar format. Use an approved preset or PNG/JPEG/WEBP/GIF base64 image.'
          });
        }
        user.avatarUrl = trimmedAvatar;
      }

      saveDatabase(db);

      res.json({
        ok: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          tier: user.tier,
          role: user.role,
          propertyRole: user.propertyRole || 'tenant',
          avatarUrl: user.avatarUrl || '',
          ...(user.personalRentalId ? { personalRentalId: user.personalRentalId } : {}),
          isPrimary: user.isPrimary,
          parentId: user.parentId,
          vaultId: user.vaultId,
          mustChangePassword: !!user.mustChangePassword,
          createdAt: user.createdAt
        }
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  /* -------------------------------------------------------------------------
   * CLOUD SYNC API ROUTES (Lightweight Cross-Device Database)
   * ------------------------------------------------------------------------- */
  
  // Health & Status
  app.get('/api/cloud-sync/status', (req, res) => {
    const vaultCount = Object.keys(db.vaults).length;
    let totalTxns = 0;
    Object.values(db.vaults).forEach(v => {
      totalTxns += (v.transactions || []).length;
    });

    res.json({
      ok: true,
      service: 'Forecaster Pro Cloud Sync Service',
      version: db.version,
      vaultCount,
      totalTxns,
      serverTime: new Date().toISOString()
    });
  });

  // Pull vault data (Protected with authentication and tenant vault isolation)
  app.get('/api/cloud-sync/vault/:vaultId', (req, res) => {
    const vaultId = (req.params.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'read');
    if (!user) return;

    const baseVault = db.vaults[vaultId] || {
      vaultId,
      updatedAt: new Date().toISOString(),
      transactions: [],
      accounts: [],
      accountTransfers: []
    };
    const propWs = db.propertyWorkspaces?.[vaultId];
    const vault = {
      ...baseVault,
      revision: Number(baseVault.revision || 0),
      medicalCases: Array.isArray(baseVault.medicalCases) ? baseVault.medicalCases : [],
      medicalDeductionLogs: Array.isArray(baseVault.medicalDeductionLogs) ? baseVault.medicalDeductionLogs : [],
      medicalFamilyMembers: Array.isArray(baseVault.medicalFamilyMembers) ? baseVault.medicalFamilyMembers : [],
      spareParts: mergeBackupCollections(
        Array.isArray(baseVault.spareParts) ? baseVault.spareParts : [],
        (Array.isArray(baseVault.stockData) ? baseVault.stockData : []).filter(isSparePartRecord)
      ),
      hiddenItems: mergeBackupCollections(
        Array.isArray(baseVault.hiddenItems) ? baseVault.hiddenItems : [],
        [
          ...(Array.isArray(baseVault.stockData) ? baseVault.stockData.filter((i: any) => i && i.isHidden) : []),
          ...(Array.isArray(baseVault.pharmacyData) ? baseVault.pharmacyData.filter((i: any) => i && i.isHidden) : [])
        ]
      ),
      rentalTenants: mergeBackupCollections(
        Array.isArray(baseVault.rentalTenants) ? baseVault.rentalTenants : [],
        Array.isArray(propWs?.tenants) ? propWs.tenants : []
      ),
      rentalReceipts: mergeBackupCollections(
        Array.isArray(baseVault.rentalReceipts) ? baseVault.rentalReceipts : [],
        Array.isArray(propWs?.receipts) ? propWs.receipts : []
      ),
      rentalDepositDeductions: Array.isArray(baseVault.rentalDepositDeductions) ? baseVault.rentalDepositDeductions : [],
      installmentPlans: Array.isArray(baseVault.installmentPlans) ? baseVault.installmentPlans : [],
      categoryIconOverrides: isPlainObject(baseVault.categoryIconOverrides) ? baseVault.categoryIconOverrides : {},
      rentalSuiteConfig: baseVault.rentalSuiteConfig || (propWs ? {
        landlord: propWs.landlord,
        template: propWs.template,
        contractTemplate: propWs.contractTemplate
      } : null)
    };
    res.json({ ok: true, revision: vault.revision, vault });
  });

  // Upload/stage binary medical attachment outside vault JSON / localStorage (Protected + 5 MB cap + strict MIME)
  app.post('/api/cloud-sync/vault/:vaultId/attachments', (req, res) => {
    const vaultId = (req.params.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'write');
    if (!user) return;
    if (user.isDemo || vaultId === 'demo-showcase-vault') {
      return res.status(403).json({ ok: false, error: 'Demo mode attachments stay ephemeral in memory and are never persisted.' });
    }

    const body = req.body || {};
    const docId = sanitizeAttachmentToken(body.docId || body.id || `doc_${Date.now()}`);
    const mimeType = String(body.mimeType || '').toLowerCase().trim();
    const fileName = String(body.fileName || 'attachment').replace(/[\r\n<>:"/\\|?*]+/g, '_').slice(0, 120);
    const dataUrl = String(body.dataUrl || '').trim();

    if (!docId) {
      return res.status(400).json({ ok: false, error: 'Invalid attachment identifier.' });
    }
    if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
      return res.status(400).json({ ok: false, error: 'Unsupported attachment MIME type. Allowed: PDF, JPEG, PNG, WEBP.' });
    }
    const match = /^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match || match[1].toLowerCase() !== mimeType) {
      return res.status(400).json({ ok: false, error: 'Invalid attachment base64 payload or MIME mismatch.' });
    }

    const buf = Buffer.from(match[2], 'base64');
    if (!buf.length || buf.length > MAX_RAW_ATTACHMENT_BYTES) {
      return res.status(413).json({
        ok: false,
        error: `Attachment exceeds maximum 5.00 MB raw limit (${(buf.length / (1024 * 1024)).toFixed(2)} MB).`
      });
    }

    const loc = resolveAttachmentFilePath(vaultId, docId);
    if (!loc) {
      return res.status(400).json({ ok: false, error: 'Invalid vault or attachment storage path.' });
    }
    try {
      if (!fs.existsSync(loc.vaultDir)) {
        fs.mkdirSync(loc.vaultDir, { recursive: true });
      }
      const record = {
        docId: loc.safeDoc,
        vaultId: loc.safeVault,
        fileName,
        mimeType,
        sizeBytes: buf.length,
        category: String(body.category || 'other').slice(0, 48),
        uploadedAt: String(body.uploadedAt || new Date().toISOString()),
        uploadedBy: user.id,
        dataUrl
      };
      fs.writeFileSync(loc.filePath, JSON.stringify(record), 'utf-8');
      const cloudUrl = `/api/cloud-sync/vault/${encodeURIComponent(vaultId)}/attachments/${encodeURIComponent(loc.safeDoc)}`;
      return res.json({
        ok: true,
        docId: loc.safeDoc,
        vaultId: loc.safeVault,
        mimeType,
        sizeBytes: buf.length,
        storageBackend: 'cloud',
        storagePath: `${loc.safeVault}/${loc.safeDoc}`,
        cloudUrl
      });
    } catch (_) {
      return res.status(500).json({ ok: false, error: 'Failed to store cloud attachment.' });
    }
  });

  // Fetch cloud attachment (Protected with read access + path confinement)
  app.get('/api/cloud-sync/vault/:vaultId/attachments/:docId', (req, res) => {
    const vaultId = (req.params.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'read');
    if (!user) return;
    const loc = resolveAttachmentFilePath(vaultId, req.params.docId);
    if (!loc || !fs.existsSync(loc.filePath)) {
      return res.status(404).json({ ok: false, error: 'Attachment not found.' });
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(loc.filePath, 'utf-8'));
      if (req.query.raw === '1') {
        const match = /^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/i.exec(String(parsed?.dataUrl || ''));
        if (!match || !ALLOWED_ATTACHMENT_MIMES.has(match[1].toLowerCase())) {
          return res.status(400).json({ ok: false, error: 'Stored attachment has invalid MIME type.' });
        }
        const buf = Buffer.from(match[2], 'base64');
        res.setHeader('Content-Type', match[1].toLowerCase());
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(buf);
      }
      return res.json({
        ok: true,
        attachment: {
          docId: parsed.docId,
          fileName: parsed.fileName,
          mimeType: parsed.mimeType,
          sizeBytes: parsed.sizeBytes,
          category: parsed.category,
          uploadedAt: parsed.uploadedAt,
          dataUrl: parsed.dataUrl
        }
      });
    } catch (_) {
      return res.status(500).json({ ok: false, error: 'Failed to read stored attachment.' });
    }
  });

  // Delete cloud attachment (Protected with delete access)
  app.delete('/api/cloud-sync/vault/:vaultId/attachments/:docId', (req, res) => {
    const vaultId = (req.params.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'delete');
    if (!user) return;
    const loc = resolveAttachmentFilePath(vaultId, req.params.docId);
    if (!loc) {
      return res.status(400).json({ ok: false, error: 'Invalid attachment identifier.' });
    }
    try {
      if (fs.existsSync(loc.filePath)) {
        fs.unlinkSync(loc.filePath);
      }
      return res.json({ ok: true, docId: loc.safeDoc, deleted: true });
    } catch (_) {
      return res.status(500).json({ ok: false, error: 'Failed to remove stored attachment.' });
    }
  });

  function sanitizeNonDemoRecords<T extends { id?: string; refId?: string; vehicleId?: string }>(items: T[], isDemoVault: boolean): T[] {
    if (isDemoVault || !Array.isArray(items)) return items;
    return items.filter(item => {
      if (!item) return false;
      if (item.id && DEMO_SEED_IDS.has(item.id)) return false;
      if (item.refId && (DEMO_SEED_IDS.has(item.refId) || item.refId === 'mnt_sample_40k' || item.refId === 'veh_sample_sedan_1' || item.refId === 'veh_sample_sedan_2')) return false;
      if (item.vehicleId && DEMO_SEED_IDS.has(item.vehicleId)) return false;
      return true;
    });
  }

  function canonicalizeRecord(val: any): any {
    if (Array.isArray(val)) return val.map(canonicalizeRecord);
    if (val && typeof val === 'object') {
      const sorted: Record<string, any> = {};
      Object.keys(val).sort().forEach(k => { sorted[k] = canonicalizeRecord(val[k]); });
      return sorted;
    }
    return val ?? null;
  }

  function stableRecordEqual(a: any, b: any): boolean {
    return JSON.stringify(canonicalizeRecord(a)) === JSON.stringify(canonicalizeRecord(b));
  }

  // Push / Merge vault data (Protected with authentication, tenant vault isolation & optimistic concurrency)
  app.post('/api/cloud-sync/vault/:vaultId', (req, res) => {
    const vaultId = (req.params.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'write');
    if (!user) return;

    const incoming = req.body || {};

    let existedInDb = Boolean(db.vaults[vaultId]);
    let current = db.vaults[vaultId];
    if (!current) {
      current = {
        vaultId,
        revision: 0,
        updatedAt: new Date().toISOString(),
        transactions: [],
        accounts: [],
        accountTransfers: []
      };
    }

    const currentRevision = Number(current.revision || 0);
    if (incoming.baseRevision !== undefined && incoming.baseRevision !== null) {
      const suppliedRev = Number(incoming.baseRevision);
      if (!Number.isFinite(suppliedRev) || suppliedRev !== currentRevision) {
        return res.status(409).json({
          ok: false,
          conflict: true,
          error: `Cloud Sync conflict: Workspace changed on another session (expected rev ${currentRevision}, got ${incoming.baseRevision}). Pull latest updates and retry.`,
          currentRevision,
          vault: current
        });
      }
    }

    const previousVaultClone = existedInDb ? JSON.parse(JSON.stringify(current)) : null;

    // Authoritative sync from active client state so deletions persist
    const isDemoVault = vaultId === 'demo-showcase-vault';
    const sanitizeNonDemo = <T extends { id?: string; refId?: string; vehicleId?: string }>(items: T[]): T[] => {
      return sanitizeNonDemoRecords(items, isDemoVault);
    };

    const roleNorm = String(user.role || '').trim().toLowerCase();
    const isMember = roleNorm === 'member' || roleNorm === 'contributor';
    const isManager = roleNorm === 'manager';
    const isOwnerOrAdmin = user.isPrimary || roleNorm === 'owner' || roleNorm === 'super_admin' || roleNorm === 'admin' || roleNorm === 'main_admin' || !!user.isMainAdmin;

    const stableEqual = stableRecordEqual;

    // Prevent Member from deleting or tampering with existing operational items or owner/manager-only collections
    const hasMissingExistingIds = (incomingArr: any[], existingArr: any[]): boolean => {
      const existingIds = (existingArr || []).filter(r => r && r.id).map(r => String(r.id));
      if (existingIds.length === 0) return false;
      const incomingIds = new Set((incomingArr || []).filter(r => r && r.id).map(r => String(r.id)));
      return existingIds.some(id => !incomingIds.has(id));
    };

    const findModifiedExistingRecordId = (existingArr: any[], incomingArr: any[]): string | null => {
      const existingMap = new Map<string, any>();
      (existingArr || []).forEach(item => { if (item && item.id) existingMap.set(String(item.id), item); });
      for (const item of (incomingArr || [])) {
        if (!item || !item.id) continue;
        const id = String(item.id);
        const existing = existingMap.get(id);
        if (existing && !stableEqual(existing, item)) return id;
      }
      return null;
    };

    const mergeNonDestructive = <T extends { id?: string }>(existingArr: T[], incomingArr: T[], allowUpdateExisting: boolean = true): T[] => {
      const map = new Map<string, T>();
      (existingArr || []).forEach(item => { if (item && item.id) map.set(String(item.id), item); });
      (incomingArr || []).forEach(item => {
        if (!item || !item.id) return;
        const id = String(item.id);
        if (allowUpdateExisting || !map.has(id)) {
          map.set(id, item);
        }
      });
      return Array.from(map.values());
    };

    if (isMember) {
      // Members cannot modify payment accounts, budgets/allocations, rentals, notifications, or org settings
      if (Array.isArray(incoming.accounts) && !stableEqual(incoming.accounts, current.accounts || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify payment accounts.' });
      }
      if (incoming.budgetLimits !== undefined && !stableEqual(incoming.budgetLimits, current.budgetLimits)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify budgets or allocations.' });
      }
      if (incoming.allocationsMode !== undefined && incoming.allocationsMode !== current.allocationsMode) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify budget allocation modes.' });
      }
      if (Array.isArray(incoming.customCategories) && !stableEqual(incoming.customCategories, current.customCategories || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify organization categories.' });
      }
      if (Array.isArray(incoming.customSubcategories) && !stableEqual(incoming.customSubcategories, current.customSubcategories || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify organization subcategories.' });
      }
      if (isPlainObject(incoming.categoryIconOverrides) && !stableEqual(incoming.categoryIconOverrides, current.categoryIconOverrides || {})) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify organization category icons.' });
      }
      if (Array.isArray(incoming.medicalFamilyMembers) && !stableEqual(incoming.medicalFamilyMembers, current.medicalFamilyMembers || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify family umbrella members.' });
      }
      if (Array.isArray(incoming.rentalProperties) && !stableEqual(incoming.rentalProperties, current.rentalProperties || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify rental properties.' });
      }
      if (Array.isArray(incoming.rentalContracts) && !stableEqual(incoming.rentalContracts, current.rentalContracts || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify rental contracts.' });
      }
      if (Array.isArray(incoming.rentalTenants) && !stableEqual(incoming.rentalTenants, current.rentalTenants || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify rental tenants.' });
      }
      if (Array.isArray(incoming.rentalReceipts) && !stableEqual(incoming.rentalReceipts, current.rentalReceipts || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify rental receipts.' });
      }
      if (Array.isArray(incoming.rentalDepositDeductions) && !stableEqual(incoming.rentalDepositDeductions, current.rentalDepositDeductions || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify deposit deductions.' });
      }
      if (Array.isArray(incoming.rentalNotifications) && !stableEqual(incoming.rentalNotifications, current.rentalNotifications || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify rental notifications.' });
      }
      if (incoming.rentalNotificationConfig !== undefined && !stableEqual(incoming.rentalNotificationConfig, current.rentalNotificationConfig)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify notification config.' });
      }
      if (incoming.rentalSuiteConfig !== undefined && !stableEqual(incoming.rentalSuiteConfig, current.rentalSuiteConfig)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify property suite configuration.' });
      }
      if (incoming.userSettings !== undefined && !stableEqual(incoming.userSettings, current.userSettings)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify organization settings.' });
      }
      if (incoming.profileUser !== undefined && !stableEqual(incoming.profileUser, current.profileUser)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Member role cannot modify organization profile settings.' });
      }

      // Members cannot delete or alter existing operational records via bulk vault sync
      const memberProtectedLists: Array<[string, any[], any[]]> = [
        ['transactions', incoming.transactions, current.transactions || []],
        ['accountTransfers', incoming.accountTransfers, current.accountTransfers || []],
        ['installmentPlans', incoming.installmentPlans, current.installmentPlans || []],
        ['vehicles', incoming.vehicles, current.vehicles || []],
        ['fuels', incoming.fuels, current.fuels || []],
        ['maint', incoming.maint, current.maint || []],
        ['stockData', incoming.stockData, current.stockData || []],
        ['pharmacyData', incoming.pharmacyData, current.pharmacyData || []],
        ['medicalCases', incoming.medicalCases, current.medicalCases || []],
        ['medicalDeductionLogs', incoming.medicalDeductionLogs, current.medicalDeductionLogs || []],
        ['spareParts', incoming.spareParts, current.spareParts || []],
        ['hiddenItems', incoming.hiddenItems, current.hiddenItems || []]
      ];
      for (const [field, incArr, curArr] of memberProtectedLists) {
        if (!Array.isArray(incArr)) continue;
        const cleanedInc = sanitizeNonDemo(incArr);
        if (hasMissingExistingIds(cleanedInc, curArr)) {
          return res.status(403).json({ ok: false, error: `RBAC Forbidden: Member role cannot delete existing ${field} records.` });
        }
        const tamperedId = findModifiedExistingRecordId(curArr, cleanedInc);
        if (tamperedId) {
          return res.status(403).json({ ok: false, error: `RBAC Forbidden: Member role cannot overwrite existing ${field} record "${tamperedId}".` });
        }
      }
    }

    if (isManager && !isOwnerOrAdmin) {
      // Managers cannot delete payment accounts or modify owner-only organization settings
      if (Array.isArray(incoming.accounts) && hasMissingExistingIds(incoming.accounts, current.accounts || [])) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Only Workspace Owners can delete payment accounts.' });
      }
      if (incoming.userSettings !== undefined && !stableEqual(incoming.userSettings, current.userSettings)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Only Workspace Owners can alter organization settings.' });
      }
      if (incoming.profileUser !== undefined && !stableEqual(incoming.profileUser, current.profileUser)) {
        return res.status(403).json({ ok: false, error: 'RBAC Forbidden: Only Workspace Owners can alter organization profile settings.' });
      }
    }

    // Apply mutations to staged clone first
    const nextVault: VaultData = JSON.parse(JSON.stringify(current));

    const normalizeTombstoneArray = (arr: any): string[] => {
      if (!Array.isArray(arr)) return [];
      return Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))).slice(-500);
    };
    const mergedDeletedTxnSet = new Set<string>(normalizeTombstoneArray(nextVault.deletedTransactionIds));
    normalizeTombstoneArray((incoming as any).deletedTransactionIds).forEach((did) => mergedDeletedTxnSet.add(did));

    const mergedDeletedTransferSet = new Set<string>(normalizeTombstoneArray(nextVault.deletedTransferIds));
    normalizeTombstoneArray((incoming as any).deletedTransferIds).forEach((did) => mergedDeletedTransferSet.add(did));

    if (!isMember) {
      if (Array.isArray(incoming.transactions) && Array.isArray(current.transactions)) {
        const incomingTxnIds = new Set(incoming.transactions.map((t: any) => t && t.id ? String(t.id) : '').filter(Boolean));
        current.transactions.forEach((t: any) => {
          if (t && t.id && !incomingTxnIds.has(String(t.id))) mergedDeletedTxnSet.add(String(t.id));
        });
      }
      if (Array.isArray(incoming.accountTransfers) && Array.isArray(current.accountTransfers)) {
        const incomingTrIds = new Set(incoming.accountTransfers.map((tr: any) => tr && tr.id ? String(tr.id) : '').filter(Boolean));
        current.accountTransfers.forEach((tr: any) => {
          if (tr && tr.id && !incomingTrIds.has(String(tr.id))) mergedDeletedTransferSet.add(String(tr.id));
        });
      }
    }

    nextVault.deletedTransactionIds = Array.from(mergedDeletedTxnSet).slice(-500);
    nextVault.deletedTransferIds = Array.from(mergedDeletedTransferSet).slice(-500);

    if (Array.isArray(incoming.transactions)) {
      const cleaned = sanitizeNonDemo(incoming.transactions);
      const merged = isMember ? mergeNonDestructive(nextVault.transactions || [], cleaned, false) : cleaned;
      nextVault.transactions = merged.filter((t: any) => !(t && t.id && mergedDeletedTxnSet.has(String(t.id))));
    } else if (Array.isArray(nextVault.transactions) && mergedDeletedTxnSet.size > 0) {
      nextVault.transactions = nextVault.transactions.filter((t: any) => !(t && t.id && mergedDeletedTxnSet.has(String(t.id))));
    }

    if (Array.isArray(incoming.accounts) && !isMember) {
      const cleanedIncomingAccounts: any[] = [];
      for (let i = 0; i < incoming.accounts.length; i++) {
        const rawAcc = incoming.accounts[i];
        const pciCheck = sanitizeAndValidatePciAccount(rawAcc);
        if (!pciCheck.valid) {
          return res.status(400).json({ ok: false, error: pciCheck.reason || 'PCI-DSS validation failed for payment account.' });
        }
        cleanedIncomingAccounts.push(pciCheck.sanitized);
      }
      if (isDemoVault) {
        nextVault.accounts = cleanedIncomingAccounts;
      } else {
        const demoAccIds = new Set(['acc_cash_default', 'acc_bank_default', 'acc_wallet_default']);
        const filtered = cleanedIncomingAccounts.filter((a: any) => a && !demoAccIds.has(a.id));
        nextVault.accounts = isManager ? mergeNonDestructive(nextVault.accounts || [], filtered) : filtered;
      }
    }

    if (Array.isArray(incoming.accountTransfers)) {
      const cleanedTransfers = sanitizeNonDemo(incoming.accountTransfers);
      const mergedTransfers = isMember
        ? mergeNonDestructive(nextVault.accountTransfers || [], cleanedTransfers, false)
        : cleanedTransfers;
      nextVault.accountTransfers = mergedTransfers.filter((tr: any) => !(tr && tr.id && mergedDeletedTransferSet.has(String(tr.id))));
    } else if (Array.isArray(nextVault.accountTransfers) && mergedDeletedTransferSet.size > 0) {
      nextVault.accountTransfers = nextVault.accountTransfers.filter((tr: any) => !(tr && tr.id && mergedDeletedTransferSet.has(String(tr.id))));
    }

    if (Array.isArray(incoming.installmentPlans)) {
      const cleaned = sanitizeNonDemo(incoming.installmentPlans);
      nextVault.installmentPlans = isMember
        ? mergeNonDestructive(nextVault.installmentPlans || [], cleaned, false)
        : cleaned;
    }

    if (!isMember) {
      if (incoming.budgetLimits) nextVault.budgetLimits = incoming.budgetLimits;
      if (incoming.allocationsMode !== undefined) nextVault.allocationsMode = incoming.allocationsMode;
      if (incoming.allocationsMonth !== undefined) nextVault.allocationsMonth = incoming.allocationsMonth;
      if (Array.isArray(incoming.customCategories)) nextVault.customCategories = incoming.customCategories;
      if (Array.isArray(incoming.customSubcategories)) nextVault.customSubcategories = incoming.customSubcategories;
      if (isPlainObject(incoming.categoryIconOverrides)) nextVault.categoryIconOverrides = incoming.categoryIconOverrides;
      if (Array.isArray(incoming.medicalFamilyMembers)) nextVault.medicalFamilyMembers = incoming.medicalFamilyMembers;
      if (Array.isArray(incoming.rentalProperties)) nextVault.rentalProperties = incoming.rentalProperties;
      if (Array.isArray(incoming.rentalContracts)) nextVault.rentalContracts = incoming.rentalContracts;
      if (Array.isArray(incoming.rentalTenants)) nextVault.rentalTenants = incoming.rentalTenants;
      if (Array.isArray(incoming.rentalReceipts)) nextVault.rentalReceipts = incoming.rentalReceipts;
      if (Array.isArray(incoming.rentalDepositDeductions)) nextVault.rentalDepositDeductions = incoming.rentalDepositDeductions;
      if (Array.isArray(incoming.rentalNotifications)) nextVault.rentalNotifications = incoming.rentalNotifications;
      if (incoming.rentalNotificationConfig !== undefined) nextVault.rentalNotificationConfig = incoming.rentalNotificationConfig;
      if (incoming.rentalSuiteConfig !== undefined) nextVault.rentalSuiteConfig = incoming.rentalSuiteConfig;
    }

    if (Array.isArray(incoming.stockData)) {
      const cleaned = sanitizeNonDemo(incoming.stockData);
      nextVault.stockData = isMember ? mergeNonDestructive(nextVault.stockData || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.pharmacyData)) {
      const cleaned = sanitizeNonDemo(incoming.pharmacyData);
      nextVault.pharmacyData = isMember ? mergeNonDestructive(nextVault.pharmacyData || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.medicalCases)) {
      const cleaned = sanitizeNonDemo(incoming.medicalCases);
      nextVault.medicalCases = isMember ? mergeNonDestructive(nextVault.medicalCases || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.medicalDeductionLogs)) {
      const cleaned = sanitizeNonDemo(incoming.medicalDeductionLogs);
      nextVault.medicalDeductionLogs = isMember ? mergeNonDestructive(nextVault.medicalDeductionLogs || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.spareParts)) {
      const cleaned = sanitizeNonDemo(incoming.spareParts);
      nextVault.spareParts = isMember ? mergeNonDestructive(nextVault.spareParts || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.hiddenItems)) {
      const cleaned = sanitizeNonDemo(incoming.hiddenItems);
      nextVault.hiddenItems = isMember ? mergeNonDestructive(nextVault.hiddenItems || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.vehicles)) {
      const cleaned = sanitizeNonDemo(incoming.vehicles);
      nextVault.vehicles = isMember ? mergeNonDestructive(nextVault.vehicles || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.fuels)) {
      const cleaned = sanitizeNonDemo(incoming.fuels);
      nextVault.fuels = isMember ? mergeNonDestructive(nextVault.fuels || [], cleaned, false) : cleaned;
    }
    if (Array.isArray(incoming.maint)) {
      const cleaned = sanitizeNonDemo(incoming.maint);
      nextVault.maint = isMember ? mergeNonDestructive(nextVault.maint || [], cleaned, false) : cleaned;
    }

    if (isOwnerOrAdmin) {
      if (incoming.userSettings !== undefined) nextVault.userSettings = incoming.userSettings;
      if (incoming.profileUser) nextVault.profileUser = buildSafeUserProfile(user, incoming.profileUser);
    }

    nextVault.revision = currentRevision + 1;
    nextVault.updatedAt = new Date().toISOString();

    db.vaults[vaultId] = nextVault;
    const saved = saveDatabase(db);
    if (!saved) {
      if (previousVaultClone) {
        db.vaults[vaultId] = previousVaultClone;
      } else {
        delete db.vaults[vaultId];
      }
      return res.status(500).json({ ok: false, error: 'Failed to persist cloud sync update to disk database.' });
    }

    res.json({
      ok: true,
      vaultId,
      revision: nextVault.revision,
      updatedAt: nextVault.updatedAt,
      transactionCount: nextVault.transactions.length,
      accountCount: nextVault.accounts.length,
      transferCount: nextVault.accountTransfers.length,
      vault: nextVault
    });
  });

  // Dedicated endpoint to immediately delete a transaction (and optional linked fee/tax entries) from cloud vault (Protected)
  app.delete('/api/cloud-sync/transactions/:id', (req, res) => {
    const id = String(req.params.id || '');
    const vaultId = String(req.query.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const cascade = String(req.query.cascade || '').toLowerCase() === 'true';
    const user = requireVaultAccess(req, res, vaultId, 'delete');
    if (!user) return;

    const vault = db.vaults[vaultId];
    if (vault && Array.isArray(vault.transactions)) {
      const prevSnapshot = JSON.parse(JSON.stringify(vault));
      const prevAuditLen = (db.auditLog || []).length;
      const targetTxn = vault.transactions.find((t: any) => t && t.id === id) || null;
      const deletedIds = new Set<string>([id]);

      if (cascade && targetTxn) {
        for (const t of vault.transactions) {
          if (!t || !t.id) continue;
          const matchesInstaPay = Boolean(targetTxn.transferGroupId && !targetTxn.isInstaPayFee && t.transferGroupId === targetTxn.transferGroupId);
          const matchesOrder = Boolean(targetTxn.orderGroupId && !targetTxn.isOrderFee && t.orderGroupId === targetTxn.orderGroupId);
          const matchesRental = Boolean(targetTxn.rentalGroupId && !targetTxn.isRentalTax && t.rentalGroupId === targetTxn.rentalGroupId);
          const matchesLinkedMain = Boolean(!targetTxn.isInstaPayFee && !targetTxn.isOrderFee && !targetTxn.isRentalTax && t.linkedMainTxnId === id);
          if (matchesInstaPay || matchesOrder || matchesRental || matchesLinkedMain) {
            deletedIds.add(String(t.id));
          }
        }
      }

      vault.transactions = vault.transactions.filter((t: any) => t && !deletedIds.has(String(t.id)));
      vault.deletedTransactionIds = Array.from(new Set([...(Array.isArray(vault.deletedTransactionIds) ? vault.deletedTransactionIds : []), ...Array.from(deletedIds)])).slice(-500);
      vault.revision = Number(vault.revision || 0) + 1;
      vault.updatedAt = new Date().toISOString();
      if (!db.auditLog) db.auditLog = [];
      db.auditLog.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: new Date().toISOString(),
        adminEmail: user.email,
        action: 'TRANSACTION_DELETED',
        category: 'security',
        details: `Deleted transaction ${id} (${deletedIds.size} entry/entries) from vault ${vaultId}.`
      });
      if (db.auditLog.length > 250) db.auditLog = db.auditLog.slice(0, 250);
      if (!saveDatabase(db)) {
        db.vaults[vaultId] = prevSnapshot;
        if (db.auditLog.length > prevAuditLen) db.auditLog.shift();
        return res.status(500).json({ ok: false, error: 'Failed to persist transaction deletion to disk database.' });
      }
    }
    res.json({ ok: true, id, message: 'Transaction removed safely from cloud database.' });
  });

  // Dedicated endpoint to immediately delete a transfer (and optional paired fee txns) from cloud vault (Protected)
  app.delete('/api/cloud-sync/transfers/:id', (req, res) => {
    const id = String(req.params.id || '');
    const vaultId = String(req.query.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const cascade = String(req.query.cascade || '').toLowerCase() === 'true';
    const user = requireVaultAccess(req, res, vaultId, 'delete');
    if (!user) return;

    const vault = db.vaults[vaultId];
    if (vault) {
      const prevSnapshot = JSON.parse(JSON.stringify(vault));
      const prevAuditLen = (db.auditLog || []).length;
      const targetTr = Array.isArray(vault.accountTransfers)
        ? vault.accountTransfers.find((tr: any) => tr && tr.id === id)
        : null;

      vault.accountTransfers = Array.isArray(vault.accountTransfers)
        ? vault.accountTransfers.filter((tr: any) => tr && tr.id !== id)
        : [];
      vault.deletedTransferIds = Array.from(new Set([...(Array.isArray(vault.deletedTransferIds) ? vault.deletedTransferIds : []), id])).slice(-500);

      if (cascade && Array.isArray(vault.transactions)) {
        const pairedIds: string[] = [];
        vault.transactions = vault.transactions.filter((t: any) => {
          if (!t) return false;
          const matchesTransfer =
            t.linkedTransferId === id ||
            Boolean(targetTr && targetTr.linkedFeeTxnId && t.id === targetTr.linkedFeeTxnId) ||
            Boolean(targetTr && targetTr.transferGroupId && t.transferGroupId === targetTr.transferGroupId && t.isInstaPayFee);
          if (matchesTransfer && t.id) {
            pairedIds.push(String(t.id));
            return false;
          }
          return true;
        });
        if (pairedIds.length > 0) {
          vault.deletedTransactionIds = Array.from(new Set([...(Array.isArray(vault.deletedTransactionIds) ? vault.deletedTransactionIds : []), ...pairedIds])).slice(-500);
        }
      }

      vault.revision = Number(vault.revision || 0) + 1;
      vault.updatedAt = new Date().toISOString();
      if (!db.auditLog) db.auditLog = [];
      db.auditLog.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: new Date().toISOString(),
        adminEmail: user.email,
        action: 'TRANSFER_DELETED',
        category: 'security',
        details: `Deleted transfer ${id} from vault ${vaultId}.`
      });
      if (db.auditLog.length > 250) db.auditLog = db.auditLog.slice(0, 250);
      if (!saveDatabase(db)) {
        db.vaults[vaultId] = prevSnapshot;
        if (db.auditLog.length > prevAuditLen) db.auditLog.shift();
        return res.status(500).json({ ok: false, error: 'Failed to persist transfer deletion to disk database.' });
      }
    }
    res.json({ ok: true, id, message: 'Transfer removed safely from cloud database.' });
  });

  // Dedicated endpoint to immediately delete a payment account from cloud vault (Protected)
  app.delete('/api/cloud-sync/accounts/:id', (req, res) => {
    const id = req.params.id;
    const vaultId = String(req.query.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'manage');
    if (!user) return;

    const vault = db.vaults[vaultId];
    if (vault && Array.isArray(vault.accounts)) {
      const prevSnapshot = JSON.parse(JSON.stringify(vault));
      const prevAuditLen = (db.auditLog || []).length;
      vault.accounts = vault.accounts.filter((a: any) => a.id !== id);
      vault.revision = Number(vault.revision || 0) + 1;
      vault.updatedAt = new Date().toISOString();
      if (!db.auditLog) db.auditLog = [];
      db.auditLog.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: new Date().toISOString(),
        adminEmail: user.email,
        action: 'ACCOUNT_DELETED',
        category: 'security',
        details: `Deleted payment account ${id} from vault ${vaultId}.`
      });
      if (db.auditLog.length > 250) db.auditLog = db.auditLog.slice(0, 250);
      if (!saveDatabase(db)) {
        db.vaults[vaultId] = prevSnapshot;
        if (db.auditLog.length > prevAuditLen) db.auditLog.shift();
        return res.status(500).json({ ok: false, error: 'Failed to persist account deletion to disk database.' });
      }
    }
    res.json({ ok: true, id, message: 'Payment account removed safely from cloud database.' });
  });

  // Dedicated endpoints for transaction history cross-device (Protected)
  app.get('/api/cloud-sync/transactions', (req, res) => {
    const vaultId = String(req.query.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'read');
    if (!user) return;

    const vault = db.vaults[vaultId] || { transactions: [] };
    res.json({ ok: true, vaultId, transactions: vault.transactions || [] });
  });

  app.post('/api/cloud-sync/transactions', (req, res) => {
    const vaultId = String(req.query.vaultId || req.body?.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
    const user = requireVaultAccess(req, res, vaultId, 'write');
    if (!user) return;

    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ ok: false, error: 'Request body must be a JSON object.' });
    }

    let rawTxns: any[] = [];
    if (body.transactions !== undefined) {
      if (!Array.isArray(body.transactions)) {
        return res.status(400).json({ ok: false, error: 'Field "transactions" must be an array.' });
      }
      rawTxns = body.transactions;
    } else if (body.transaction !== undefined) {
      if (!body.transaction || typeof body.transaction !== 'object' || Array.isArray(body.transaction)) {
        return res.status(400).json({ ok: false, error: 'Field "transaction" must be a valid transaction object.' });
      }
      rawTxns = [body.transaction];
    } else {
      return res.status(400).json({ ok: false, error: 'Payload must include a "transactions" array or "transaction" object.' });
    }

    for (let i = 0; i < rawTxns.length; i++) {
      const check = validateRecord('transactions', rawTxns[i]);
      if (!check.valid) {
        return res.status(400).json({
          ok: false,
          error: `Invalid transaction at index ${i}: ${check.reason || 'Schema validation failed.'}`
        });
      }
    }

    const isDemoVault = vaultId === 'demo-showcase-vault';
    const sanitizedTxns = sanitizeNonDemoRecords(rawTxns, isDemoVault);
    const filteredDemoSeedCount = rawTxns.length - sanitizedTxns.length;

    let vault = db.vaults[vaultId];
    if (!vault) {
      vault = {
        vaultId,
        updatedAt: new Date().toISOString(),
        transactions: [],
        accounts: [],
        accountTransfers: []
      };
      db.vaults[vaultId] = vault;
    }

    const txnMap = new Map<string, any>();
    (vault.transactions || []).forEach(t => { if (t && t.id) txnMap.set(String(t.id), t); });

    const isMember = user.role === 'member' || user.role === 'contributor';
    if (isMember) {
      for (const incomingTxn of sanitizedTxns) {
        const txnId = String(incomingTxn.id);
        const existingTxn = txnMap.get(txnId);
        if (existingTxn && !stableRecordEqual(existingTxn, incomingTxn)) {
          return res.status(403).json({
            ok: false,
            error: `RBAC Forbidden: Member role cannot modify existing transaction "${txnId}".`
          });
        }
      }
      for (const incomingTxn of sanitizedTxns) {
        const txnId = String(incomingTxn.id);
        if (!txnMap.has(txnId)) {
          txnMap.set(txnId, incomingTxn);
        }
      }
    } else {
      for (const incomingTxn of sanitizedTxns) {
        txnMap.set(String(incomingTxn.id), incomingTxn);
      }
    }

    vault.transactions = Array.from(txnMap.values());
    vault.updatedAt = new Date().toISOString();
    saveDatabase(db);

    res.json({
      ok: true,
      count: vault.transactions.length,
      filteredDemoSeedCount,
      transactions: vault.transactions
    });
  });

  /* -------------------------------------------------------------------------
   * COMPREHENSIVE BACKUP, RESTORATION & VALIDATION ENGINE (VERSION 2.0.0)
   * Supports full application snapshots and independent modular backups across:
   * 1. Financial transactions and accounts
   * 2. Budgets and allocations
   * 3. Inventory and pharmacy stock
   * 4. Spare parts and stock movements
   * 5. Vehicles and vehicle history
   * 6. Fuel transactions and fuel history
   * 7. Maintenance and associated expenses
   * 8. Rental properties and contracts
   * 9. Notifications and user settings
   * ------------------------------------------------------------------------- */

  function isPlainObject(val: any): val is Record<string, any> {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  function canonicalizeBackupValue(val: any): any {
    if (val === null || val === undefined || typeof val !== 'object') {
      return val;
    }
    if (Array.isArray(val)) {
      return val.map(canonicalizeBackupValue);
    }
    const sorted: Record<string, any> = {};
    for (const key of Object.keys(val).sort()) {
      if (val[key] !== undefined) {
        sorted[key] = canonicalizeBackupValue(val[key]);
      }
    }
    return sorted;
  }

  function stableBackupDeepEqual(a: any, b: any): boolean {
    return JSON.stringify(canonicalizeBackupValue(a)) === JSON.stringify(canonicalizeBackupValue(b));
  }

  function computeBackupModulesChecksum(modulesPayload: any): string {
    return crypto.createHash('sha256').update(JSON.stringify(modulesPayload)).digest('hex');
  }

  function constantTimeHexEqual(expectedHex: string, suppliedHex: string): boolean {
    const cleanExpected = String(expectedHex || '').trim().toLowerCase();
    const cleanSupplied = String(suppliedHex || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(cleanExpected) || !/^[a-f0-9]{64}$/.test(cleanSupplied)) {
      return false;
    }
    const bufA = Buffer.from(cleanExpected, 'utf8');
    const bufB = Buffer.from(cleanSupplied, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  function isSparePartRecord(item: any): boolean {
    return Boolean(
      item &&
      typeof item === 'object' &&
      (item.itemType === 'vehicle-spare-part' || item.itemType === 'residential-spare-part' || item.category === 'Spare Parts')
    );
  }

  function mergeBackupCollections(primary: any[], secondary: any[]): any[] {
    const map = new Map<string, any>();
    (Array.isArray(primary) ? primary : []).forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const key = item.id ? String(item.id) : `__p_${idx}`;
        map.set(key, item);
      }
    });
    (Array.isArray(secondary) ? secondary : []).forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const key = item.id ? String(item.id) : `__s_${idx}`;
        if (!map.has(key)) {
          map.set(key, item);
        } else {
          map.set(key, { ...item, ...map.get(key) });
        }
      }
    });
    return Array.from(map.values());
  }

  function buildSafeUserProfile(user: UserRecord, vaultProfileUser?: any) {
    const p = isPlainObject(vaultProfileUser) ? vaultProfileUser : {};
    const isMaster = !user.isDemo && (!!user.isMainAdmin || user.role === 'main_admin');
    return {
      id: user.id,
      name: user.name || p.name || '',
      email: user.email || p.email || '',
      role: user.isDemo && (user.role === 'owner' || user.role === 'main_admin') ? 'manager' : (user.role || (user.isPrimary ? 'owner' : 'member')),
      propertyRole: p.propertyRole || user.propertyRole || 'tenant',
      tier: user.tier || 'Free Tier',
      vaultId: user.vaultId,
      isPrimary: user.isDemo ? false : !!user.isPrimary,
      isMainAdmin: isMaster,
      isDemo: !!user.isDemo,
      avatarUrl: user.avatarUrl || p.avatarUrl || '',
      createdAt: user.createdAt,
      lastLogin: user.lastLogin
    };
  }

  const LEGACY_BACKUP_FLAT_KEYS = [
    'transactions', 'pro_transactions',
    'accounts', 'pro_accounts',
    'accountTransfers', 'pro_account_transfers',
    'installmentPlans', 'pro_installment_plans_v1',
    'budgetLimits', 'pro_budget_limits',
    'allocationsMode', 'pro_allocations_mode',
    'allocationsMonth', 'pro_allocations_month',
    'customCategories', 'pro_custom_categories',
    'customSubcategories', 'pro_custom_subcategories',
    'categoryIconOverrides', 'pro_category_icon_overrides_v1',
    'stockData', 'pro_stock',
    'pharmacyData', 'pro_pharmacy',
    'medicalCases', 'pro_medical_cases_v1',
    'medicalDeductionLogs', 'pro_medical_deduction_logs_v1',
    'medicalFamilyMembers', 'pro_family_members_v1',
    'spareParts', 'pro_spare_parts',
    'hiddenItems', 'pro_hidden_items',
    'vehicles', 'pro_vehicles',
    'fuels', 'pro_vehicle_fuel',
    'maint', 'pro_vehicle_maintenance',
    'rentalProperties', 'pro_rental_properties_v1',
    'rentalContracts', 'pro_rental_contracts_v1',
    'rentalTenants', 'pro_rental_tenants_v1',
    'rentalReceipts', 'pro_rental_receipts_v1',
    'rentalDepositDeductions', 'pro_rental_deposit_deductions_v1',
    'rentalSuiteConfig', 'pro_rental_suite_config_v1',
    'rentalNotifications', 'pro_rental_notifications_v1',
    'rentalNotificationConfig', 'pro_rental_notification_config_v1',
    'theme', 'pro_theme',
    'userProfile', 'forecaster_profile_user',
    'notificationConfig',
    'autoSync'
  ] as const;

  const PROHIBITED_PCI_SAD_KEYS = new Set([
    'cvv', 'cvc', 'cvv2', 'cid', 'cav2', 'securitycode', 'pin', 'pinblock',
    'track1', 'track2', 'trackdata', 'magneticstripe', 'emvdata', 'chipdata',
    'fullpan', 'cardnumber', 'pan', 'ibanfull', 'password', 'secret'
  ]);

  function isLuhnValidDigits(digits: string): boolean {
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    let alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = digits.charCodeAt(i) - 48;
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  function hasProhibitedPanDigits(val: unknown): boolean {
    if (typeof val !== 'string') return false;
    const matches = val.match(/(?:\d[\s-]?){13,19}/g) || [];
    for (const m of matches) {
      const digits = m.replace(/[\s-]/g, '');
      if (digits.length >= 13 && digits.length <= 19 && (isLuhnValidDigits(digits) || digits.length >= 15)) {
        return true;
      }
    }
    return false;
  }

  function sanitizeAndValidatePciAccount(item: any): { valid: boolean; reason?: string; sanitized?: any } {
    if (!isPlainObject(item)) {
      return { valid: false, reason: 'Account record must be a valid JSON object' };
    }
    const sanitized: Record<string, any> = {};
    for (const k of Object.keys(item)) {
      const normKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (PROHIBITED_PCI_SAD_KEYS.has(normKey)) {
        const v = item[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          return { valid: false, reason: `PCI-DSS Violation: Prohibited authentication field "${k}" cannot be persisted.` };
        }
        continue;
      }
      sanitized[k] = item[k];
    }

    const checkFields = ['label', 'name', 'nickname', 'bank', 'provider', 'accountSubtype', 'last4'];
    for (const f of checkFields) {
      if (hasProhibitedPanDigits(sanitized[f])) {
        return { valid: false, reason: `PCI-DSS Violation: Full card/account number detected in "${f}". Only masked last 4 digits are allowed.` };
      }
    }

    if (sanitized.last4 !== undefined && sanitized.last4 !== null && String(sanitized.last4).trim() !== '') {
      const l4 = String(sanitized.last4).trim();
      if (!/^\d{4}$/.test(l4)) {
        return { valid: false, reason: 'PCI-DSS Violation: Account last4 must be exactly 4 digits.' };
      }
      sanitized.last4 = l4;
    }

    return { valid: true, sanitized };
  }

  function hasPrototypePollutionKeys(obj: any): boolean {
    if (!obj || typeof obj !== 'object') return false;
    if (Array.isArray(obj)) return obj.some(hasPrototypePollutionKeys);
    for (const k of Object.keys(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      if (obj[k] && typeof obj[k] === 'object' && hasPrototypePollutionKeys(obj[k])) return true;
    }
    return false;
  }

  function validateRecord(moduleType: string, item: any): { valid: boolean; reason?: string } {
    if (!isPlainObject(item)) {
      return { valid: false, reason: 'Record must be a valid JSON object' };
    }
    if (hasPrototypePollutionKeys(item)) {
      return { valid: false, reason: 'Prohibited prototype pollution key detected in record payload' };
    }

    switch (moduleType) {
      case 'transactions':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid transaction ID' };
        if (item.amount === undefined || item.amount === null || typeof item.amount === 'boolean' || !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0) {
          return { valid: false, reason: 'Amount must be a finite non-negative number' };
        }
        if (item.orderFeeAmount !== undefined && item.orderFeeAmount !== null && (typeof item.orderFeeAmount === 'boolean' || !Number.isFinite(Number(item.orderFeeAmount)) || Number(item.orderFeeAmount) < 0)) {
          return { valid: false, reason: 'orderFeeAmount must be a finite non-negative number' };
        }
        if (item.instaPayFeeAmount !== undefined && item.instaPayFeeAmount !== null && (typeof item.instaPayFeeAmount === 'boolean' || !Number.isFinite(Number(item.instaPayFeeAmount)) || Number(item.instaPayFeeAmount) < 0)) {
          return { valid: false, reason: 'instaPayFeeAmount must be a finite non-negative number' };
        }
        if (item.taxAmount !== undefined && item.taxAmount !== null && (typeof item.taxAmount === 'boolean' || !Number.isFinite(Number(item.taxAmount)) || Number(item.taxAmount) < 0)) {
          return { valid: false, reason: 'taxAmount must be a finite non-negative number' };
        }
        if (item.taxRate !== undefined && item.taxRate !== null && (typeof item.taxRate === 'boolean' || !Number.isFinite(Number(item.taxRate)) || Number(item.taxRate) < 0 || Number(item.taxRate) > 100)) {
          return { valid: false, reason: 'taxRate must be a finite percentage between 0 and 100' };
        }
        if (item.taxPaidBy !== undefined && item.taxPaidBy !== null && item.taxPaidBy !== '' && !['landlord', 'tenant'].includes(String(item.taxPaidBy).toLowerCase())) {
          return { valid: false, reason: 'taxPaidBy must be "landlord" or "tenant"' };
        }
        if (!item.type || !['income', 'expense'].includes(String(item.type).toLowerCase())) {
          return { valid: false, reason: 'Transaction type must be "income" or "expense"' };
        }
        if (!item.date || typeof item.date !== 'string' || !item.date.trim()) return { valid: false, reason: 'Missing or invalid date' };
        return { valid: true };

      case 'accounts': {
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid account ID' };
        if ((!item.label || typeof item.label !== 'string' || !item.label.trim()) && (!item.name || typeof item.name !== 'string' || !item.name.trim())) {
          return { valid: false, reason: 'Account requires a label or name' };
        }
        if (!item.type || typeof item.type !== 'string' || !item.type.trim()) return { valid: false, reason: 'Account requires an account type' };
        if (item.initialBalance !== undefined && item.initialBalance !== null && (typeof item.initialBalance === 'boolean' || !Number.isFinite(Number(item.initialBalance)))) {
          return { valid: false, reason: 'Account initialBalance must be a finite number' };
        }
        if (item.balance !== undefined && item.balance !== null && (typeof item.balance === 'boolean' || !Number.isFinite(Number(item.balance)))) {
          return { valid: false, reason: 'Account balance must be a finite number' };
        }
        const pciCheck = sanitizeAndValidatePciAccount(item);
        if (!pciCheck.valid) {
          return { valid: false, reason: pciCheck.reason || 'PCI-DSS validation failed for account' };
        }
        return { valid: true };
      }

      case 'transfers':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid transfer ID' };
        if (!(item.fromAccountId || item.fromId) || !(item.toAccountId || item.toId)) return { valid: false, reason: 'Transfer requires fromAccountId and toAccountId' };
        if (item.amount === undefined || item.amount === null || typeof item.amount === 'boolean' || !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0) {
          return { valid: false, reason: 'Transfer amount must be a finite non-negative number' };
        }
        return { valid: true };

      case 'installmentPlans':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid installment plan ID' };
        if ((!item.title || typeof item.title !== 'string' || !item.title.trim()) && (!item.providerCategoryId || typeof item.providerCategoryId !== 'string' || !item.providerCategoryId.trim())) {
          return { valid: false, reason: 'Installment plan requires a title or provider category' };
        }
        if (item.totalAmount === undefined || item.totalAmount === null || typeof item.totalAmount === 'boolean' || !Number.isFinite(Number(item.totalAmount)) || Number(item.totalAmount) < 0) {
          return { valid: false, reason: 'Installment plan totalAmount must be a finite non-negative number' };
        }
        return { valid: true };

      case 'stockData':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid stock item ID' };
        if (!item.name || typeof item.name !== 'string' || !item.name.trim()) return { valid: false, reason: 'Stock item requires a name' };
        if (item.currentStock !== undefined && item.currentStock !== null && (typeof item.currentStock === 'boolean' || !Number.isFinite(Number(item.currentStock)) || Number(item.currentStock) < 0)) {
          return { valid: false, reason: 'Current stock must be a finite non-negative number' };
        }
        return { valid: true };

      case 'pharmacyData':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid medication ID' };
        if (!item.name || typeof item.name !== 'string' || !item.name.trim()) return { valid: false, reason: 'Medication requires a name' };
        if (item.currentStock !== undefined && item.currentStock !== null && (typeof item.currentStock === 'boolean' || !Number.isFinite(Number(item.currentStock)) || Number(item.currentStock) < 0)) {
          return { valid: false, reason: 'Medication stock must be a finite non-negative number' };
        }
        return { valid: true };

      case 'medicalCases':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid medical case ID' };
        if ((!item.title || typeof item.title !== 'string' || !item.title.trim()) && (!item.patientName || typeof item.patientName !== 'string' || !item.patientName.trim())) {
          return { valid: false, reason: 'Medical case requires a title or patientName' };
        }
        if (item.status !== undefined && !['active', 'ongoing', 'resolved'].includes(String(item.status).toLowerCase())) {
          return { valid: false, reason: 'Medical case status must be active, ongoing, or resolved' };
        }
        if (item.medications !== undefined && !Array.isArray(item.medications)) {
          return { valid: false, reason: 'Medical case medications must be an array' };
        }
        if (item.visits !== undefined && !Array.isArray(item.visits)) {
          return { valid: false, reason: 'Medical case visits must be an array' };
        }
        if (item.conditionTags !== undefined && !Array.isArray(item.conditionTags)) {
          return { valid: false, reason: 'Medical case conditionTags must be an array' };
        }
        if (item.readings !== undefined && !Array.isArray(item.readings)) {
          return { valid: false, reason: 'Medical case readings must be an array' };
        }
        return { valid: true };

      case 'medicalDeductionLogs':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid medical deduction log ID' };
        if (!item.pharmacyItemId && !item.itemNameSnapshot) {
          return { valid: false, reason: 'Medical deduction log requires pharmacyItemId or itemNameSnapshot' };
        }
        if (item.quantityDeducted !== undefined && item.quantityDeducted !== null && (typeof item.quantityDeducted === 'boolean' || !Number.isFinite(Number(item.quantityDeducted)) || Number(item.quantityDeducted) < 0)) {
          return { valid: false, reason: 'Medical deduction quantityDeducted must be a finite non-negative number' };
        }
        return { valid: true };

      case 'spareParts':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid spare part ID' };
        if (!item.name || typeof item.name !== 'string' || !item.name.trim()) return { valid: false, reason: 'Spare part requires a name' };
        if (item.quantity !== undefined && item.quantity !== null && (typeof item.quantity === 'boolean' || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) < 0)) {
          return { valid: false, reason: 'Spare part quantity must be a finite non-negative number' };
        }
        if (item.currentStock !== undefined && item.currentStock !== null && (typeof item.currentStock === 'boolean' || !Number.isFinite(Number(item.currentStock)) || Number(item.currentStock) < 0)) {
          return { valid: false, reason: 'Spare part currentStock must be a finite non-negative number' };
        }
        return { valid: true };

      case 'hiddenItems':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid hidden item ID' };
        if ((!item.name || typeof item.name !== 'string' || !item.name.trim()) && (!item.title || typeof item.title !== 'string' || !item.title.trim())) {
          return { valid: false, reason: 'Hidden item requires a name or title' };
        }
        return { valid: true };

      case 'vehicles':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid vehicle ID' };
        if (!item.plate && !item.model && !item.name) return { valid: false, reason: 'Vehicle requires plate or model' };
        return { valid: true };

      case 'fuels':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid fuel log ID' };
        if (!item.vehicleId || typeof item.vehicleId !== 'string' || !item.vehicleId.trim()) return { valid: false, reason: 'Fuel log requires a target vehicleId' };
        if (item.liters !== undefined && item.liters !== null && (typeof item.liters === 'boolean' || !Number.isFinite(Number(item.liters)) || Number(item.liters) < 0)) {
          return { valid: false, reason: 'Liters must be a finite non-negative number' };
        }
        if (item.cost !== undefined && item.cost !== null && (typeof item.cost === 'boolean' || !Number.isFinite(Number(item.cost)) || Number(item.cost) < 0)) {
          return { valid: false, reason: 'Fuel cost must be a finite non-negative number' };
        }
        return { valid: true };

      case 'maint':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid maintenance record ID' };
        if (!item.vehicleId || typeof item.vehicleId !== 'string' || !item.vehicleId.trim()) return { valid: false, reason: 'Maintenance record requires vehicleId' };
        if (item.cost !== undefined && item.cost !== null && (typeof item.cost === 'boolean' || !Number.isFinite(Number(item.cost)) || Number(item.cost) < 0)) {
          return { valid: false, reason: 'Maintenance cost must be a finite non-negative number' };
        }
        return { valid: true };

      case 'rentalProperties':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid property ID' };
        if (!item.title && !item.name && !item.nameEN && !item.address && !item.addressEN) return { valid: false, reason: 'Property requires title or address' };
        return { valid: true };

      case 'rentalContracts':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid contract ID' };
        if (!item.propertyId || typeof item.propertyId !== 'string' || !item.propertyId.trim()) return { valid: false, reason: 'Contract requires propertyId' };
        if (item.rentAmount !== undefined && item.rentAmount !== null && (typeof item.rentAmount === 'boolean' || !Number.isFinite(Number(item.rentAmount)) || Number(item.rentAmount) < 0)) {
          return { valid: false, reason: 'Contract rentAmount must be a finite non-negative number' };
        }
        if (item.taxRate !== undefined && item.taxRate !== null && (typeof item.taxRate === 'boolean' || !Number.isFinite(Number(item.taxRate)) || Number(item.taxRate) < 0 || Number(item.taxRate) > 100)) {
          return { valid: false, reason: 'Contract taxRate must be a finite percentage between 0 and 100' };
        }
        if (item.taxPaidBy !== undefined && item.taxPaidBy !== null && item.taxPaidBy !== '' && !['landlord', 'tenant'].includes(String(item.taxPaidBy).toLowerCase())) {
          return { valid: false, reason: 'Contract taxPaidBy must be "landlord" or "tenant"' };
        }
        if (item.contractRole !== undefined && item.contractRole !== null && item.contractRole !== '' && !['landlord', 'tenant'].includes(String(item.contractRole).toLowerCase())) {
          return { valid: false, reason: 'Contract contractRole must be "landlord" or "tenant"' };
        }
        return { valid: true };

      case 'rentalTenants':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid tenant ID' };
        if ((!item.fullName || typeof item.fullName !== 'string' || !item.fullName.trim()) && (!item.name || typeof item.name !== 'string' || !item.name.trim())) {
          return { valid: false, reason: 'Tenant record requires fullName or name' };
        }
        return { valid: true };

      case 'rentalReceipts':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid receipt ID' };
        if (!item.receiptNumber && !item.propertyId && !item.tenantName) {
          return { valid: false, reason: 'Receipt requires receiptNumber, propertyId, or tenantName' };
        }
        if (item.totalAmount !== undefined && item.totalAmount !== null && (typeof item.totalAmount === 'boolean' || !Number.isFinite(Number(item.totalAmount)) || Number(item.totalAmount) < 0)) {
          return { valid: false, reason: 'Receipt totalAmount must be a finite non-negative number' };
        }
        return { valid: true };

      case 'rentalDepositDeductions':
        if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return { valid: false, reason: 'Missing or invalid deposit deduction ID' };
        if (item.amount !== undefined && item.amount !== null && (typeof item.amount === 'boolean' || !Number.isFinite(Number(item.amount)) || Number(item.amount) < 0)) {
          return { valid: false, reason: 'Deposit deduction amount must be a finite non-negative number' };
        }
        return { valid: true };

      case 'rentalNotifications':
        if (!item.id && !item.timestamp) return { valid: false, reason: 'Notification requires id or timestamp' };
        return { valid: true };

      default:
        return { valid: true };
    }
  }

  function classifyBackupEnvelope(raw: any): {
    isGenuineLegacyV1: boolean;
    detectedVersion: string;
  } {
    const hasFormat = 'format' in raw && raw.format !== undefined && raw.format !== null;
    const hasSchemaVersion = 'schemaVersion' in raw && raw.schemaVersion !== undefined && raw.schemaVersion !== null;
    const hasVersion = 'version' in raw && raw.version !== undefined && raw.version !== null;
    const hasModules = 'modules' in raw && raw.modules !== undefined && raw.modules !== null;
    const hasChecksum = 'checksum' in raw && raw.checksum !== undefined && raw.checksum !== null;
    const hasSummary = 'summary' in raw && raw.summary !== undefined && raw.summary !== null;
    const hasLegacyFlatKey = LEGACY_BACKUP_FLAT_KEYS.some(k => raw[k] !== undefined);

    const versionStr = hasVersion ? String(raw.version).trim() : '';
    const schemaVersionStr = hasSchemaVersion ? String(raw.schemaVersion).trim() : '';
    const versionIsV1 = !hasVersion || /^1(\.\d+)*$/.test(versionStr);
    const schemaIsV1 = !hasSchemaVersion || schemaVersionStr === '1.0.0';

    // Explicit legacy policy:
    // ONLY payloads without v2 envelope markers (format, modules, checksum, summary)
    // and without non-v1 schema/version tags, containing recognized flat legacy keys,
    // are treated as genuine legacy v1.0.0 unchecksummed backups.
    const isGenuineLegacyV1 =
      !hasFormat &&
      !hasModules &&
      !hasChecksum &&
      !hasSummary &&
      schemaIsV1 &&
      versionIsV1 &&
      hasLegacyFlatKey;

    let detectedVersion = 'unknown';
    if (hasSchemaVersion) {
      detectedVersion = schemaVersionStr || 'invalid';
    } else if (isGenuineLegacyV1) {
      detectedVersion = hasVersion ? versionStr : '1.0.0';
    } else if (hasVersion) {
      detectedVersion = versionStr || 'invalid';
    } else if (hasFormat || hasModules || hasChecksum || hasSummary) {
      detectedVersion = '2.0.0-incomplete';
    }

    return { isGenuineLegacyV1, detectedVersion };
  }

  function normalizeBackupData(raw: any) {
    if (!isPlainObject(raw)) {
      throw new Error('Invalid backup payload: content must be a JSON object.');
    }

    const { isGenuineLegacyV1, detectedVersion } = classifyBackupEnvelope(raw);
    const sourceOrg = raw.organizationId || raw.vaultId || raw.vault || 'default';
    const ownerEmail = raw.ownerEmail || (raw.forecaster_profile_user?.email) || '';
    const ownerUserId = raw.ownerUserId || '';

    // If version 2 envelope, read strictly from raw.modules; only legacy v1 reads flat top-level keys
    const m = isPlainObject(raw.modules) ? raw.modules : {};

    const financial = isGenuineLegacyV1
      ? {
          transactions: Array.isArray(raw.transactions) ? raw.transactions : (Array.isArray(raw.pro_transactions) ? raw.pro_transactions : []),
          accounts: Array.isArray(raw.accounts) ? raw.accounts : (Array.isArray(raw.pro_accounts) ? raw.pro_accounts : []),
          transfers: Array.isArray(raw.accountTransfers) ? raw.accountTransfers : (Array.isArray(raw.pro_account_transfers) ? raw.pro_account_transfers : []),
          installmentPlans: Array.isArray(raw.installmentPlans) ? raw.installmentPlans : (Array.isArray(raw.pro_installment_plans_v1) ? raw.pro_installment_plans_v1 : [])
        }
      : {
          transactions: Array.isArray(m.financial?.transactions) ? m.financial.transactions : [],
          accounts: Array.isArray(m.financial?.accounts) ? m.financial.accounts : [],
          transfers: Array.isArray(m.financial?.transfers) ? m.financial.transfers : [],
          installmentPlans: Array.isArray(m.financial?.installmentPlans) ? m.financial.installmentPlans : []
        };

    const budgets = isGenuineLegacyV1
      ? {
          limits: raw.budgetLimits || raw.pro_budget_limits || null,
          allocationsMode: raw.allocationsMode || raw.pro_allocations_mode || null,
          allocationsMonth: raw.allocationsMonth || raw.pro_allocations_month || null,
          customCategories: Array.isArray(raw.customCategories) ? raw.customCategories : (Array.isArray(raw.pro_custom_categories) ? raw.pro_custom_categories : []),
          customSubcategories: Array.isArray(raw.customSubcategories) ? raw.customSubcategories : (Array.isArray(raw.pro_custom_subcategories) ? raw.pro_custom_subcategories : []),
          categoryIconOverrides: isPlainObject(raw.categoryIconOverrides) ? raw.categoryIconOverrides : (isPlainObject(raw.pro_category_icon_overrides_v1) ? raw.pro_category_icon_overrides_v1 : {})
        }
      : {
          limits: m.budgets?.limits ?? null,
          allocationsMode: m.budgets?.allocationsMode ?? null,
          allocationsMonth: m.budgets?.allocationsMonth ?? null,
          customCategories: Array.isArray(m.budgets?.customCategories) ? m.budgets.customCategories : [],
          customSubcategories: Array.isArray(m.budgets?.customSubcategories) ? m.budgets.customSubcategories : [],
          categoryIconOverrides: isPlainObject(m.budgets?.categoryIconOverrides) ? m.budgets.categoryIconOverrides : {}
        };

    const inventory = isGenuineLegacyV1
      ? {
          stockData: Array.isArray(raw.stockData) ? raw.stockData : (Array.isArray(raw.pro_stock) ? raw.pro_stock : []),
          pharmacyData: Array.isArray(raw.pharmacyData) ? raw.pharmacyData : (Array.isArray(raw.pro_pharmacy) ? raw.pro_pharmacy : []),
          medicalCases: Array.isArray(raw.medicalCases) ? raw.medicalCases : (Array.isArray(raw.pro_medical_cases_v1) ? raw.pro_medical_cases_v1 : []),
          medicalDeductionLogs: Array.isArray(raw.medicalDeductionLogs) ? raw.medicalDeductionLogs : (Array.isArray(raw.pro_medical_deduction_logs_v1) ? raw.pro_medical_deduction_logs_v1 : []),
          spareParts: Array.isArray(raw.spareParts) ? raw.spareParts : (Array.isArray(raw.pro_spare_parts) ? raw.pro_spare_parts : []),
          hiddenItems: Array.isArray(raw.hiddenItems) ? raw.hiddenItems : (Array.isArray(raw.pro_hidden_items) ? raw.pro_hidden_items : [])
        }
      : {
          stockData: Array.isArray(m.inventory?.stockData) ? m.inventory.stockData : [],
          pharmacyData: Array.isArray(m.inventory?.pharmacyData) ? m.inventory.pharmacyData : [],
          medicalCases: Array.isArray(m.inventory?.medicalCases) ? m.inventory.medicalCases : [],
          medicalDeductionLogs: Array.isArray(m.inventory?.medicalDeductionLogs) ? m.inventory.medicalDeductionLogs : [],
          spareParts: Array.isArray(m.inventory?.spareParts) ? m.inventory.spareParts : [],
          hiddenItems: Array.isArray(m.inventory?.hiddenItems) ? m.inventory.hiddenItems : []
        };

    const fleet = isGenuineLegacyV1
      ? {
          vehicles: Array.isArray(raw.vehicles) ? raw.vehicles : (Array.isArray(raw.pro_vehicles) ? raw.pro_vehicles : []),
          fuels: Array.isArray(raw.fuels) ? raw.fuels : (Array.isArray(raw.pro_vehicle_fuel) ? raw.pro_vehicle_fuel : []),
          maint: Array.isArray(raw.maint) ? raw.maint : (Array.isArray(raw.pro_vehicle_maintenance) ? raw.pro_vehicle_maintenance : [])
        }
      : {
          vehicles: Array.isArray(m.fleet?.vehicles) ? m.fleet.vehicles : [],
          fuels: Array.isArray(m.fleet?.fuels) ? m.fleet.fuels : [],
          maint: Array.isArray(m.fleet?.maint) ? m.fleet.maint : []
        };

    const rentals = isGenuineLegacyV1
      ? {
          properties: Array.isArray(raw.rentalProperties) ? raw.rentalProperties : (Array.isArray(raw.pro_rental_properties_v1) ? raw.pro_rental_properties_v1 : []),
          contracts: Array.isArray(raw.rentalContracts) ? raw.rentalContracts : (Array.isArray(raw.pro_rental_contracts_v1) ? raw.pro_rental_contracts_v1 : []),
          tenants: Array.isArray(raw.rentalTenants) ? raw.rentalTenants : (Array.isArray(raw.pro_rental_tenants_v1) ? raw.pro_rental_tenants_v1 : []),
          receipts: Array.isArray(raw.rentalReceipts) ? raw.rentalReceipts : (Array.isArray(raw.pro_rental_receipts_v1) ? raw.pro_rental_receipts_v1 : []),
          depositDeductions: Array.isArray(raw.rentalDepositDeductions) ? raw.rentalDepositDeductions : (Array.isArray(raw.pro_rental_deposit_deductions_v1) ? raw.pro_rental_deposit_deductions_v1 : []),
          notifications: Array.isArray(raw.rentalNotifications) ? raw.rentalNotifications : (Array.isArray(raw.pro_rental_notifications_v1) ? raw.pro_rental_notifications_v1 : []),
          notificationConfig: raw.rentalNotificationConfig || raw.pro_rental_notification_config_v1 || null,
          suiteConfig: raw.rentalSuiteConfig || raw.pro_rental_suite_config_v1 || null
        }
      : {
          properties: Array.isArray(m.rentals?.properties) ? m.rentals.properties : [],
          contracts: Array.isArray(m.rentals?.contracts) ? m.rentals.contracts : [],
          tenants: Array.isArray(m.rentals?.tenants) ? m.rentals.tenants : [],
          receipts: Array.isArray(m.rentals?.receipts) ? m.rentals.receipts : [],
          depositDeductions: Array.isArray(m.rentals?.depositDeductions) ? m.rentals.depositDeductions : [],
          notifications: Array.isArray(m.rentals?.notifications) ? m.rentals.notifications : [],
          notificationConfig: m.rentals?.notificationConfig ?? null,
          suiteConfig: m.rentals?.suiteConfig ?? null
        };

    const settings = isGenuineLegacyV1
      ? {
          theme: raw.theme || raw.pro_theme || null,
          userProfile: raw.userProfile || raw.forecaster_profile_user || null,
          notificationConfig: raw.notificationConfig || null,
          autoSync: raw.autoSync !== undefined ? raw.autoSync : null,
          familyMembers: Array.isArray(raw.medicalFamilyMembers) ? raw.medicalFamilyMembers : (Array.isArray(raw.pro_family_members_v1) ? raw.pro_family_members_v1 : [])
        }
      : {
          theme: m.settings?.theme ?? null,
          userProfile: m.settings?.userProfile ?? null,
          notificationConfig: m.settings?.notificationConfig ?? null,
          autoSync: m.settings?.autoSync !== undefined ? m.settings.autoSync : null,
          familyMembers: Array.isArray(m.settings?.familyMembers) ? m.settings.familyMembers : []
        };

    return {
      isGenuineLegacyV1,
      detectedVersion,
      sourceOrg,
      ownerEmail,
      ownerUserId,
      modules: { financial, budgets, inventory, fleet, rentals, settings }
    };
  }

  function buildBackupEnvelope(vault: VaultData, user: UserRecord, moduleFilter: string = 'all'): ForecasterBackupEnvelope {
    const filter = (moduleFilter || 'all').toLowerCase();

    const isAll = filter === 'all';
    const isFin = isAll || filter === 'financial';
    const isBud = isAll || filter === 'budgets';
    const isInv = isAll || filter === 'inventory';
    const isPrt = isAll || filter === 'parts';
    const isFlt = isAll || filter === 'fleet';
    const isRnt = isAll || filter === 'rentals';
    const isSet = isAll || filter === 'settings';

    const rawStockData = Array.isArray(vault.stockData) ? vault.stockData : [];
    const rawPharmacyData = Array.isArray(vault.pharmacyData) ? vault.pharmacyData : [];
    const rawSpareParts = mergeBackupCollections(
      Array.isArray(vault.spareParts) ? vault.spareParts : [],
      rawStockData.filter(isSparePartRecord)
    );
    const rawHiddenItems = mergeBackupCollections(
      Array.isArray(vault.hiddenItems) ? vault.hiddenItems : [],
      [
        ...rawStockData.filter(i => i && i.isHidden),
        ...rawPharmacyData.filter(i => i && i.isHidden),
        ...rawSpareParts.filter(i => i && i.isHidden)
      ]
    );

    const stockItems = filter === 'parts'
      ? rawStockData.filter(isSparePartRecord)
      : rawStockData;

    const propWs = db.propertyWorkspaces?.[vault.vaultId];
    const rentalTenants = mergeBackupCollections(
      Array.isArray(vault.rentalTenants) ? vault.rentalTenants : [],
      Array.isArray(propWs?.tenants) ? propWs.tenants : []
    );
    const rentalReceipts = mergeBackupCollections(
      Array.isArray(vault.rentalReceipts) ? vault.rentalReceipts : [],
      Array.isArray(propWs?.receipts) ? propWs.receipts : []
    );
    const rentalDepositDeductions = Array.isArray(vault.rentalDepositDeductions) ? vault.rentalDepositDeductions : [];
    const rentalSuiteConfig = vault.rentalSuiteConfig || (propWs ? {
      landlord: propWs.landlord || null,
      template: propWs.template || null,
      contractTemplate: propWs.contractTemplate || null
    } : null);

    const envelopeModules = {
      financial: {
        transactions: isFin ? (Array.isArray(vault.transactions) ? vault.transactions : []) : [],
        accounts: isFin ? (Array.isArray(vault.accounts) ? vault.accounts : []) : [],
        transfers: isFin ? (Array.isArray(vault.accountTransfers) ? vault.accountTransfers : []) : [],
        installmentPlans: isFin ? (Array.isArray(vault.installmentPlans) ? vault.installmentPlans : []) : []
      },
      budgets: {
        limits: isBud ? (vault.budgetLimits || null) : null,
        allocationsMode: isBud ? (vault.allocationsMode || null) : null,
        allocationsMonth: isBud ? (vault.allocationsMonth || null) : null,
        customCategories: isBud ? (Array.isArray(vault.customCategories) ? vault.customCategories : []) : [],
        customSubcategories: isBud ? (Array.isArray(vault.customSubcategories) ? vault.customSubcategories : []) : [],
        categoryIconOverrides: isBud && isPlainObject(vault.categoryIconOverrides) ? vault.categoryIconOverrides : {}
      },
      inventory: {
        stockData: (isInv || isPrt) ? stockItems : [],
        pharmacyData: isInv ? rawPharmacyData : [],
        medicalCases: isInv ? hydrateMedicalCaseAttachmentsFromDisk(vault.vaultId, Array.isArray(vault.medicalCases) ? vault.medicalCases : []) : [],
        medicalDeductionLogs: isInv ? (Array.isArray(vault.medicalDeductionLogs) ? vault.medicalDeductionLogs : []) : [],
        spareParts: (isInv || isPrt) ? rawSpareParts : [],
        hiddenItems: (isInv || isPrt) ? rawHiddenItems : []
      },
      fleet: {
        vehicles: isFlt ? (Array.isArray(vault.vehicles) ? vault.vehicles : []) : [],
        fuels: isFlt ? (Array.isArray(vault.fuels) ? vault.fuels : []) : [],
        maint: isFlt ? (Array.isArray(vault.maint) ? vault.maint : []) : []
      },
      rentals: {
        properties: isRnt ? (Array.isArray(vault.rentalProperties) ? vault.rentalProperties : []) : [],
        contracts: isRnt ? (Array.isArray(vault.rentalContracts) ? vault.rentalContracts : []) : [],
        tenants: isRnt ? rentalTenants : [],
        receipts: isRnt ? rentalReceipts : [],
        depositDeductions: isRnt ? rentalDepositDeductions : [],
        notifications: isRnt ? (Array.isArray(vault.rentalNotifications) ? vault.rentalNotifications : []) : [],
        notificationConfig: isRnt ? (vault.rentalNotificationConfig || null) : null,
        suiteConfig: isRnt ? rentalSuiteConfig : null
      },
      settings: {
        theme: isSet ? (vault.userSettings?.theme || null) : null,
        userProfile: isSet ? buildSafeUserProfile(user, vault.profileUser) : null,
        notificationConfig: isSet ? (vault.rentalNotificationConfig || null) : null,
        autoSync: isSet ? (vault.userSettings?.autoSync ?? true) : true,
        familyMembers: isSet ? (Array.isArray(vault.medicalFamilyMembers) ? vault.medicalFamilyMembers : []) : []
      }
    };

    const totalRecords =
      envelopeModules.financial.transactions.length +
      envelopeModules.financial.accounts.length +
      envelopeModules.financial.transfers.length +
      envelopeModules.financial.installmentPlans.length +
      envelopeModules.budgets.customCategories.length +
      envelopeModules.inventory.stockData.length +
      envelopeModules.inventory.pharmacyData.length +
      envelopeModules.inventory.medicalCases.length +
      envelopeModules.inventory.medicalDeductionLogs.length +
      envelopeModules.inventory.spareParts.length +
      envelopeModules.inventory.hiddenItems.length +
      envelopeModules.fleet.vehicles.length +
      envelopeModules.fleet.fuels.length +
      envelopeModules.fleet.maint.length +
      envelopeModules.rentals.properties.length +
      envelopeModules.rentals.contracts.length +
      envelopeModules.rentals.tenants.length +
      envelopeModules.rentals.receipts.length +
      envelopeModules.rentals.depositDeductions.length +
      envelopeModules.rentals.notifications.length;

    const summary = {
      transactionsCount: envelopeModules.financial.transactions.length,
      accountsCount: envelopeModules.financial.accounts.length,
      transfersCount: envelopeModules.financial.transfers.length,
      installmentPlansCount: envelopeModules.financial.installmentPlans.length,
      budgetLimitsSet: !!envelopeModules.budgets.limits,
      customCategoriesCount: envelopeModules.budgets.customCategories.length,
      stockItemsCount: envelopeModules.inventory.stockData.length,
      pharmacyItemsCount: envelopeModules.inventory.pharmacyData.length,
      medicalCasesCount: envelopeModules.inventory.medicalCases.length,
      medicalDeductionLogsCount: envelopeModules.inventory.medicalDeductionLogs.length,
      sparePartsCount: envelopeModules.inventory.spareParts.length,
      hiddenItemsCount: envelopeModules.inventory.hiddenItems.length,
      vehiclesCount: envelopeModules.fleet.vehicles.length,
      fuelLogsCount: envelopeModules.fleet.fuels.length,
      maintenanceLogsCount: envelopeModules.fleet.maint.length,
      rentalPropertiesCount: envelopeModules.rentals.properties.length,
      rentalContractsCount: envelopeModules.rentals.contracts.length,
      rentalTenantsCount: envelopeModules.rentals.tenants.length,
      rentalReceiptsCount: envelopeModules.rentals.receipts.length,
      rentalDepositDeductionsCount: envelopeModules.rentals.depositDeductions.length,
      rentalNotificationsCount: envelopeModules.rentals.notifications.length,
      rentalSuiteConfigSet: !!envelopeModules.rentals.suiteConfig,
      totalRecords
    };

    const checksum = computeBackupModulesChecksum(envelopeModules);

    const envelope: ForecasterBackupEnvelope = {
      format: 'forecaster-pro-backup',
      schemaVersion: '2.0.0',
      appVersion: '2.5.0',
      exportedAt: new Date().toISOString(),
      organizationId: vault.vaultId,
      ownerEmail: user.email,
      ownerUserId: user.id,
      moduleFilter: filter,
      checksum,
      summary,
      modules: envelopeModules
    };

    return envelope;
  }

  function validateBackupPayload(rawPayload: any, targetVault: VaultData, _user: UserRecord) {
    const normalized = normalizeBackupData(rawPayload);
    const { modules, detectedVersion, sourceOrg, ownerEmail, isGenuineLegacyV1 } = normalized;

    const integrityErrors: Array<{ module: string; id: string; reason: string; code: string }> = [];
    const recordErrors: Array<{ module: string; id: string; reason: string }> = [];
    const incompatibilities: string[] = [];

    let checksumVerified = false;
    let computedChecksum: string | null = null;
    const suppliedChecksum = typeof rawPayload.checksum === 'string' ? rawPayload.checksum.trim() : null;

    if (isGenuineLegacyV1) {
      incompatibilities.push(`Legacy backup format (${detectedVersion}) detected. Normalized automatically to schema 2.0.0 under explicit unchecksummed legacy policy.`);

      // Verify legacy collection container types (never silently ignore non-array/corrupt structures)
      const legacyArrayPairs: Array<[string, string]> = [
        ['transactions', 'pro_transactions'],
        ['accounts', 'pro_accounts'],
        ['accountTransfers', 'pro_account_transfers'],
        ['installmentPlans', 'pro_installment_plans_v1'],
        ['customCategories', 'pro_custom_categories'],
        ['customSubcategories', 'pro_custom_subcategories'],
        ['stockData', 'pro_stock'],
        ['pharmacyData', 'pro_pharmacy'],
        ['medicalCases', 'pro_medical_cases_v1'],
        ['medicalDeductionLogs', 'pro_medical_deduction_logs_v1'],
        ['medicalFamilyMembers', 'pro_family_members_v1'],
        ['spareParts', 'pro_spare_parts'],
        ['hiddenItems', 'pro_hidden_items'],
        ['vehicles', 'pro_vehicles'],
        ['fuels', 'pro_vehicle_fuel'],
        ['maint', 'pro_vehicle_maintenance'],
        ['rentalProperties', 'pro_rental_properties_v1'],
        ['rentalContracts', 'pro_rental_contracts_v1'],
        ['rentalTenants', 'pro_rental_tenants_v1'],
        ['rentalReceipts', 'pro_rental_receipts_v1'],
        ['rentalDepositDeductions', 'pro_rental_deposit_deductions_v1'],
        ['rentalNotifications', 'pro_rental_notifications_v1']
      ];

      for (const [a, b] of legacyArrayPairs) {
        if (rawPayload[a] !== undefined && !Array.isArray(rawPayload[a])) {
          integrityErrors.push({ module: 'legacy', id: a, code: 'MALFORMED_COLLECTION', reason: `Legacy field "${a}" must be an array.` });
        }
        if (rawPayload[b] !== undefined && !Array.isArray(rawPayload[b])) {
          integrityErrors.push({ module: 'legacy', id: b, code: 'MALFORMED_COLLECTION', reason: `Legacy field "${b}" must be an array.` });
        }
        if (rawPayload[a] !== undefined && rawPayload[b] !== undefined && !stableBackupDeepEqual(rawPayload[a], rawPayload[b])) {
          integrityErrors.push({ module: 'consistency', id: `${a}/${b}`, code: 'ALIAS_MISMATCH', reason: `Legacy fields "${a}" and "${b}" contain conflicting data.` });
        }
      }
    } else {
      // Schema 2.0.0 / non-legacy envelope strict verification
      const hasFormat = 'format' in rawPayload && rawPayload.format !== undefined && rawPayload.format !== null;
      if (!hasFormat) {
        integrityErrors.push({ module: 'envelope', id: 'format', code: 'MISSING_FORMAT', reason: 'Missing required backup envelope format ("forecaster-pro-backup").' });
      } else if (rawPayload.format !== 'forecaster-pro-backup') {
        integrityErrors.push({ module: 'envelope', id: 'format', code: 'UNSUPPORTED_FORMAT', reason: `Unsupported backup format "${String(rawPayload.format)}". Expected "forecaster-pro-backup".` });
      }

      const hasSchemaVersion = 'schemaVersion' in rawPayload && rawPayload.schemaVersion !== undefined && rawPayload.schemaVersion !== null;
      if (!hasSchemaVersion) {
        if (rawPayload.version !== undefined && rawPayload.version !== null && String(rawPayload.version) !== '2.0.0') {
          integrityErrors.push({ module: 'envelope', id: 'schemaVersion', code: 'UNSUPPORTED_VERSION', reason: `Unsupported backup version "${String(rawPayload.version)}".` });
        } else {
          integrityErrors.push({ module: 'envelope', id: 'schemaVersion', code: 'MISSING_VERSION', reason: 'Missing required backup schemaVersion ("2.0.0").' });
        }
      } else if (rawPayload.schemaVersion !== '2.0.0') {
        integrityErrors.push({ module: 'envelope', id: 'schemaVersion', code: 'UNSUPPORTED_VERSION', reason: `Unsupported backup schemaVersion "${String(rawPayload.schemaVersion)}". Expected "2.0.0".` });
      }

      if (!isPlainObject(rawPayload.modules)) {
        integrityErrors.push({ module: 'envelope', id: 'modules', code: 'TRUNCATED_OR_MALFORMED_ENVELOPE', reason: 'Missing or malformed "modules" container in v2.0.0 backup envelope.' });
      } else {
        const m = rawPayload.modules;
        const requiredSections = ['financial', 'budgets', 'inventory', 'fleet', 'rentals', 'settings'] as const;
        for (const sec of requiredSections) {
          if (!isPlainObject(m[sec])) {
            integrityErrors.push({ module: `modules.${sec}`, id: sec, code: 'TRUNCATED_OR_MALFORMED_MODULE', reason: `Truncated or malformed module section "modules.${sec}".` });
          }
        }

        const requiredArrays: Array<[string, string]> = [
          ['financial', 'transactions'],
          ['financial', 'accounts'],
          ['financial', 'transfers'],
          ['inventory', 'stockData'],
          ['inventory', 'pharmacyData'],
          ['fleet', 'vehicles'],
          ['fleet', 'fuels'],
          ['fleet', 'maint'],
          ['rentals', 'properties'],
          ['rentals', 'contracts'],
          ['rentals', 'notifications']
        ];
        for (const [sec, field] of requiredArrays) {
          if (isPlainObject(m[sec])) {
            if (!(field in m[sec]) || !Array.isArray(m[sec][field])) {
              integrityErrors.push({
                module: `modules.${sec}`,
                id: field,
                code: 'TRUNCATED_OR_MALFORMED_COLLECTION',
                reason: `Expected array for "modules.${sec}.${field}" in v2.0.0 backup envelope.`
              });
            }
          }
        }

        if (isPlainObject(m.financial)) {
          if (m.financial.installmentPlans !== undefined && !Array.isArray(m.financial.installmentPlans)) {
            integrityErrors.push({ module: 'modules.financial', id: 'installmentPlans', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.financial.installmentPlans".' });
          }
        }
        if (isPlainObject(m.budgets)) {
          if (m.budgets.customCategories !== undefined && !Array.isArray(m.budgets.customCategories)) {
            integrityErrors.push({ module: 'modules.budgets', id: 'customCategories', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.budgets.customCategories".' });
          }
          if (m.budgets.customSubcategories !== undefined && !Array.isArray(m.budgets.customSubcategories)) {
            integrityErrors.push({ module: 'modules.budgets', id: 'customSubcategories', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.budgets.customSubcategories".' });
          }
          if (m.budgets.categoryIconOverrides !== undefined && !isPlainObject(m.budgets.categoryIconOverrides)) {
            integrityErrors.push({ module: 'modules.budgets', id: 'categoryIconOverrides', code: 'MALFORMED_OBJECT', reason: 'Expected object for "modules.budgets.categoryIconOverrides".' });
          }
        }
        if (isPlainObject(m.inventory)) {
          if (m.inventory.medicalCases !== undefined && !Array.isArray(m.inventory.medicalCases)) {
            integrityErrors.push({ module: 'modules.inventory', id: 'medicalCases', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.inventory.medicalCases".' });
          }
          if (m.inventory.medicalDeductionLogs !== undefined && !Array.isArray(m.inventory.medicalDeductionLogs)) {
            integrityErrors.push({ module: 'modules.inventory', id: 'medicalDeductionLogs', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.inventory.medicalDeductionLogs".' });
          }
          if (m.inventory.spareParts !== undefined && !Array.isArray(m.inventory.spareParts)) {
            integrityErrors.push({ module: 'modules.inventory', id: 'spareParts', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.inventory.spareParts".' });
          }
          if (m.inventory.hiddenItems !== undefined && !Array.isArray(m.inventory.hiddenItems)) {
            integrityErrors.push({ module: 'modules.inventory', id: 'hiddenItems', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.inventory.hiddenItems".' });
          }
        }
        if (isPlainObject(m.rentals)) {
          if (m.rentals.tenants !== undefined && !Array.isArray(m.rentals.tenants)) {
            integrityErrors.push({ module: 'modules.rentals', id: 'tenants', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.rentals.tenants".' });
          }
          if (m.rentals.receipts !== undefined && !Array.isArray(m.rentals.receipts)) {
            integrityErrors.push({ module: 'modules.rentals', id: 'receipts', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.rentals.receipts".' });
          }
          if (m.rentals.depositDeductions !== undefined && !Array.isArray(m.rentals.depositDeductions)) {
            integrityErrors.push({ module: 'modules.rentals', id: 'depositDeductions', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.rentals.depositDeductions".' });
          }
          if (m.rentals.suiteConfig !== undefined && m.rentals.suiteConfig !== null && !isPlainObject(m.rentals.suiteConfig)) {
            integrityErrors.push({ module: 'modules.rentals', id: 'suiteConfig', code: 'MALFORMED_OBJECT', reason: 'Expected object or null for "modules.rentals.suiteConfig".' });
          }
        }
        if (isPlainObject(m.settings)) {
          if (m.settings.familyMembers !== undefined && !Array.isArray(m.settings.familyMembers)) {
            integrityErrors.push({ module: 'modules.settings', id: 'familyMembers', code: 'MALFORMED_COLLECTION', reason: 'Expected array for "modules.settings.familyMembers".' });
          }
        }

        // Verify SHA-256 checksum
        if (!suppliedChecksum) {
          integrityErrors.push({
            module: 'envelope',
            id: 'checksum',
            code: 'MISSING_CHECKSUM',
            reason: 'Missing required SHA-256 integrity checksum for schema 2.0.0 backup.'
          });
        } else if (!/^[a-f0-9]{64}$/i.test(suppliedChecksum)) {
          integrityErrors.push({
            module: 'envelope',
            id: 'checksum',
            code: 'INVALID_CHECKSUM_FORMAT',
            reason: 'Malformed SHA-256 checksum format in backup envelope.'
          });
        } else {
          computedChecksum = computeBackupModulesChecksum(rawPayload.modules);
          if (constantTimeHexEqual(computedChecksum, suppliedChecksum)) {
            checksumVerified = true;
          } else {
            integrityErrors.push({
              module: 'envelope',
              id: 'checksum',
              code: 'CHECKSUM_MISMATCH',
              reason: 'Backup integrity checksum verification failed: payload has been tampered with or corrupted.'
            });
          }
        }

        // Verify consistency between modules.* and any top-level backward-compatibility aliases
        const aliasMappings: Array<{ section: string; field: string; aliases: string[] }> = [
          { section: 'financial', field: 'transactions', aliases: ['transactions', 'pro_transactions'] },
          { section: 'financial', field: 'accounts', aliases: ['accounts', 'pro_accounts'] },
          { section: 'financial', field: 'transfers', aliases: ['accountTransfers', 'pro_account_transfers'] },
          { section: 'financial', field: 'installmentPlans', aliases: ['installmentPlans', 'pro_installment_plans_v1'] },
          { section: 'budgets', field: 'limits', aliases: ['budgetLimits', 'pro_budget_limits'] },
          { section: 'budgets', field: 'allocationsMode', aliases: ['allocationsMode', 'pro_allocations_mode'] },
          { section: 'budgets', field: 'allocationsMonth', aliases: ['allocationsMonth', 'pro_allocations_month'] },
          { section: 'budgets', field: 'customCategories', aliases: ['customCategories', 'pro_custom_categories'] },
          { section: 'budgets', field: 'customSubcategories', aliases: ['customSubcategories', 'pro_custom_subcategories'] },
          { section: 'budgets', field: 'categoryIconOverrides', aliases: ['categoryIconOverrides', 'pro_category_icon_overrides_v1'] },
          { section: 'inventory', field: 'stockData', aliases: ['stockData', 'pro_stock'] },
          { section: 'inventory', field: 'pharmacyData', aliases: ['pharmacyData', 'pro_pharmacy'] },
          { section: 'inventory', field: 'medicalCases', aliases: ['medicalCases', 'pro_medical_cases_v1'] },
          { section: 'inventory', field: 'medicalDeductionLogs', aliases: ['medicalDeductionLogs', 'pro_medical_deduction_logs_v1'] },
          { section: 'inventory', field: 'spareParts', aliases: ['spareParts', 'pro_spare_parts'] },
          { section: 'inventory', field: 'hiddenItems', aliases: ['hiddenItems', 'pro_hidden_items'] },
          { section: 'fleet', field: 'vehicles', aliases: ['vehicles', 'pro_vehicles'] },
          { section: 'fleet', field: 'fuels', aliases: ['fuels', 'pro_vehicle_fuel'] },
          { section: 'fleet', field: 'maint', aliases: ['maint', 'pro_vehicle_maintenance'] },
          { section: 'rentals', field: 'properties', aliases: ['rentalProperties', 'pro_rental_properties_v1'] },
          { section: 'rentals', field: 'contracts', aliases: ['rentalContracts', 'pro_rental_contracts_v1'] },
          { section: 'rentals', field: 'tenants', aliases: ['rentalTenants', 'pro_rental_tenants_v1'] },
          { section: 'rentals', field: 'receipts', aliases: ['rentalReceipts', 'pro_rental_receipts_v1'] },
          { section: 'rentals', field: 'depositDeductions', aliases: ['rentalDepositDeductions', 'pro_rental_deposit_deductions_v1'] },
          { section: 'rentals', field: 'notifications', aliases: ['rentalNotifications', 'pro_rental_notifications_v1'] },
          { section: 'rentals', field: 'notificationConfig', aliases: ['rentalNotificationConfig', 'pro_rental_notification_config_v1'] },
          { section: 'rentals', field: 'suiteConfig', aliases: ['rentalSuiteConfig', 'pro_rental_suite_config_v1'] },
          { section: 'settings', field: 'theme', aliases: ['theme', 'pro_theme'] },
          { section: 'settings', field: 'userProfile', aliases: ['userProfile', 'forecaster_profile_user'] },
          { section: 'settings', field: 'notificationConfig', aliases: ['notificationConfig'] },
          { section: 'settings', field: 'autoSync', aliases: ['autoSync'] },
          { section: 'settings', field: 'familyMembers', aliases: ['medicalFamilyMembers', 'pro_family_members_v1'] }
        ];

        for (const mapping of aliasMappings) {
          const secObj = m[mapping.section];
          const hasModuleField = isPlainObject(secObj) && (mapping.field in secObj) && secObj[mapping.field] !== undefined;
          for (const aliasKey of mapping.aliases) {
            if (aliasKey in rawPayload && rawPayload[aliasKey] !== undefined) {
              if (!hasModuleField) {
                integrityErrors.push({
                  module: 'consistency',
                  id: aliasKey,
                  code: 'INCONSISTENT_MODULE_DATA',
                  reason: `Top-level alias "${aliasKey}" supplied without matching "modules.${mapping.section}.${mapping.field}".`
                });
              } else if (!stableBackupDeepEqual(secObj[mapping.field], rawPayload[aliasKey])) {
                integrityErrors.push({
                  module: 'consistency',
                  id: aliasKey,
                  code: 'ALIAS_MISMATCH',
                  reason: `Inconsistent backup data: top-level "${aliasKey}" does not match "modules.${mapping.section}.${mapping.field}".`
                });
              }
            }
          }
        }
      }

      // Verify summary counters if summary block is provided
      if (rawPayload.summary !== undefined) {
        if (!isPlainObject(rawPayload.summary)) {
          integrityErrors.push({ module: 'envelope', id: 'summary', code: 'MALFORMED_SUMMARY', reason: 'Backup summary must be a valid object.' });
        } else {
          const s = rawPayload.summary;
          const customCatLen = Array.isArray(modules.budgets.customCategories) ? modules.budgets.customCategories.length : 0;
          const installmentPlansLen = Array.isArray(modules.financial.installmentPlans) ? modules.financial.installmentPlans.length : 0;
          const medCasesLen = Array.isArray(modules.inventory.medicalCases) ? modules.inventory.medicalCases.length : 0;
          const medLogsLen = Array.isArray(modules.inventory.medicalDeductionLogs) ? modules.inventory.medicalDeductionLogs.length : 0;
          const computedEnvelopeTotal =
            modules.financial.transactions.length +
            modules.financial.accounts.length +
            modules.financial.transfers.length +
            installmentPlansLen +
            customCatLen +
            modules.inventory.stockData.length +
            modules.inventory.pharmacyData.length +
            medCasesLen +
            medLogsLen +
            modules.inventory.spareParts.length +
            modules.inventory.hiddenItems.length +
            modules.fleet.vehicles.length +
            modules.fleet.fuels.length +
            modules.fleet.maint.length +
            modules.rentals.properties.length +
            modules.rentals.contracts.length +
            modules.rentals.tenants.length +
            modules.rentals.receipts.length +
            modules.rentals.depositDeductions.length +
            modules.rentals.notifications.length;

          const countChecks: Array<[string, number]> = [
            ['transactionsCount', modules.financial.transactions.length],
            ['accountsCount', modules.financial.accounts.length],
            ['transfersCount', modules.financial.transfers.length],
            ['installmentPlansCount', installmentPlansLen],
            ['customCategoriesCount', customCatLen],
            ['stockItemsCount', modules.inventory.stockData.length],
            ['pharmacyItemsCount', modules.inventory.pharmacyData.length],
            ['medicalCasesCount', medCasesLen],
            ['medicalDeductionLogsCount', medLogsLen],
            ['sparePartsCount', modules.inventory.spareParts.length],
            ['hiddenItemsCount', modules.inventory.hiddenItems.length],
            ['vehiclesCount', modules.fleet.vehicles.length],
            ['fuelLogsCount', modules.fleet.fuels.length],
            ['maintenanceLogsCount', modules.fleet.maint.length],
            ['rentalPropertiesCount', modules.rentals.properties.length],
            ['rentalContractsCount', modules.rentals.contracts.length],
            ['rentalTenantsCount', modules.rentals.tenants.length],
            ['rentalReceiptsCount', modules.rentals.receipts.length],
            ['rentalDepositDeductionsCount', modules.rentals.depositDeductions.length],
            ['rentalNotificationsCount', modules.rentals.notifications.length],
            ['totalRecords', computedEnvelopeTotal]
          ];
          for (const [field, expectedCount] of countChecks) {
            if (typeof s[field] === 'number' && s[field] !== expectedCount) {
              integrityErrors.push({
                module: 'envelope.summary',
                id: field,
                code: 'SUMMARY_COUNT_MISMATCH',
                reason: `Truncated or inconsistent backup: summary.${field} (${s[field]}) does not match parsed count (${expectedCount}).`
              });
            }
          }
        }
      }
    }

    const ownershipMatch = sourceOrg === targetVault.vaultId;
    if (!ownershipMatch) {
      incompatibilities.push(`Backup belongs to organization "${sourceOrg}". Records will be safely mapped into your authorized organization "${targetVault.vaultId}".`);
    }

    const moduleSummary: Record<string, { total: number; valid: number; duplicates: number; newRecords: number; invalid: number }> = {};

    function auditCollection(moduleKey: string, subKey: string, incomingList: any[], existingList: any[]) {
      const safeList = Array.isArray(incomingList) ? incomingList : [];
      const existingIds = new Set((existingList || []).filter((r: any) => r && r.id).map((r: any) => String(r.id)));
      let valid = 0;
      let duplicates = 0;
      let newRecords = 0;
      let invalid = 0;

      safeList.forEach((item, idx) => {
        const check = validateRecord(subKey, item);
        const recordId = item?.id ? String(item.id) : `idx_${idx}`;
        if (!check.valid) {
          invalid++;
          recordErrors.push({ module: `${moduleKey}.${subKey}`, id: recordId, reason: check.reason || 'Invalid structure' });
        } else {
          valid++;
          if (existingIds.has(recordId)) {
            duplicates++;
          } else {
            newRecords++;
          }
        }
      });

      moduleSummary[`${moduleKey}.${subKey}`] = {
        total: safeList.length,
        valid,
        duplicates,
        newRecords,
        invalid
      };
    }

    const targetPropWs = db.propertyWorkspaces?.[targetVault.vaultId];
    const existingSpareParts = mergeBackupCollections(
      targetVault.spareParts || [],
      (targetVault.stockData || []).filter(isSparePartRecord)
    );
    const existingHiddenItems = mergeBackupCollections(
      targetVault.hiddenItems || [],
      [
        ...(targetVault.stockData || []).filter((i: any) => i && i.isHidden),
        ...(targetVault.pharmacyData || []).filter((i: any) => i && i.isHidden)
      ]
    );
    const existingTenants = mergeBackupCollections(targetVault.rentalTenants || [], targetPropWs?.tenants || []);
    const existingReceipts = mergeBackupCollections(targetVault.rentalReceipts || [], targetPropWs?.receipts || []);

    auditCollection('financial', 'transactions', modules.financial.transactions, targetVault.transactions);
    auditCollection('financial', 'accounts', modules.financial.accounts, targetVault.accounts);
    auditCollection('financial', 'transfers', modules.financial.transfers, targetVault.accountTransfers);
    auditCollection('financial', 'installmentPlans', modules.financial.installmentPlans || [], targetVault.installmentPlans || []);
    auditCollection('inventory', 'stockData', modules.inventory.stockData, targetVault.stockData || []);
    auditCollection('inventory', 'pharmacyData', modules.inventory.pharmacyData, targetVault.pharmacyData || []);
    auditCollection('inventory', 'medicalCases', modules.inventory.medicalCases || [], targetVault.medicalCases || []);
    auditCollection('inventory', 'medicalDeductionLogs', modules.inventory.medicalDeductionLogs || [], targetVault.medicalDeductionLogs || []);
    auditCollection('inventory', 'spareParts', modules.inventory.spareParts, existingSpareParts);
    auditCollection('inventory', 'hiddenItems', modules.inventory.hiddenItems, existingHiddenItems);
    auditCollection('fleet', 'vehicles', modules.fleet.vehicles, targetVault.vehicles || []);
    auditCollection('fleet', 'fuels', modules.fleet.fuels, targetVault.fuels || []);
    auditCollection('fleet', 'maint', modules.fleet.maint, targetVault.maint || []);
    auditCollection('rentals', 'rentalProperties', modules.rentals.properties, targetVault.rentalProperties || []);
    auditCollection('rentals', 'rentalContracts', modules.rentals.contracts, targetVault.rentalContracts || []);
    auditCollection('rentals', 'rentalTenants', modules.rentals.tenants, existingTenants);
    auditCollection('rentals', 'rentalReceipts', modules.rentals.receipts, existingReceipts);
    auditCollection('rentals', 'rentalDepositDeductions', modules.rentals.depositDeductions, targetVault.rentalDepositDeductions || []);
    auditCollection('rentals', 'rentalNotifications', modules.rentals.notifications, targetVault.rentalNotifications || []);

    let totalRecords = 0;
    let validRecordCount = 0;
    let invalidRecordCount = 0;
    let existingDuplicateCount = 0;
    let newRecordCount = 0;

    Object.values(moduleSummary).forEach(s => {
      totalRecords += s.total;
      validRecordCount += s.valid;
      invalidRecordCount += s.invalid;
      existingDuplicateCount += s.duplicates;
      newRecordCount += s.newRecords;
    });

    const errors = [...integrityErrors.map(e => ({ module: e.module, id: e.id, reason: e.reason, code: e.code })), ...recordErrors];
    const hasIntegrityFailures = integrityErrors.length > 0;
    const integrityStatus: 'verified' | 'legacy_exempt' | 'failed' = hasIntegrityFailures
      ? 'failed'
      : (isGenuineLegacyV1 ? 'legacy_exempt' : (checksumVerified ? 'verified' : 'failed'));

    const classification: 'v2_checksum_verified' | 'legacy_v1_unchecksummed' | 'rejected' =
      integrityStatus === 'verified' && invalidRecordCount === 0
        ? 'v2_checksum_verified'
        : (integrityStatus === 'legacy_exempt' && invalidRecordCount === 0
          ? 'legacy_v1_unchecksummed'
          : 'rejected');

    // Fail closed: any integrity failure OR any invalid record invalidates the entire backup payload
    const isValid = integrityStatus !== 'failed' && invalidRecordCount === 0;
    const restoreAllowed = isValid && (integrityStatus === 'verified' || integrityStatus === 'legacy_exempt');
    const hasWarnings = errors.length > 0 || invalidRecordCount > 0 || incompatibilities.length > 0;

    return {
      ok: true,
      valid: isValid,
      restoreAllowed,
      classification,
      integrityStatus,
      checksumVerified,
      computedChecksum,
      suppliedChecksum,
      hasWarnings,
      detectedVersion,
      sourceOrganization: sourceOrg,
      targetOrganization: targetVault.vaultId,
      ownerEmail,
      ownershipMatch,
      totalRecords,
      validRecordCount,
      invalidRecordCount,
      existingDuplicateCount,
      newRecordCount,
      moduleSummary,
      integrityErrors,
      errors,
      incompatibilities,
      normalized
    };
  }

  function executeBackupRestore(
    rawPayload: any,
    targetVault: VaultData,
    user: UserRecord,
    options: { mode?: 'merge' | 'replace'; selectedModules?: string[] } = {}
  ) {
    const validation = validateBackupPayload(rawPayload, targetVault, user);
    // Fail-closed enforcement: never discard invalid records or bypass integrity checks on restore
    if (!validation.valid || !validation.restoreAllowed || validation.integrityStatus === 'failed' || validation.invalidRecordCount > 0 || validation.errors.length > 0) {
      const detail = validation.errors.map(e => `${e.module}[${e.id}]: ${e.reason}`).join('; ') || 'Backup failed integrity or schema validation.';
      throw new Error(`Backup validation failed: ${detail}`);
    }

    const mode = options.mode === 'replace' ? 'replace' : 'merge';
    const selected = options.selectedModules && options.selectedModules.length > 0
      ? options.selectedModules.map(m => m.toLowerCase())
      : ['all'];

    const shouldProcess = (modName: string) => selected.includes('all') || selected.includes(modName.toLowerCase());

    const { modules } = validation.normalized;
    const restoredSummary: Record<string, { inserted: number; updated: number; preserved: number; total: number }> = {};

    // Capture full pre-restore vault & workspace snapshot BEFORE any mutation
    const preRestoreVaultSnapshot: VaultData = JSON.parse(JSON.stringify(targetVault));
    const existedInDb = Boolean(db.vaults[targetVault.vaultId]);
    if (!db.propertyWorkspaces) db.propertyWorkspaces = {};
    const existingPropWs = db.propertyWorkspaces[targetVault.vaultId];
    const preRestorePropWsSnapshot = existingPropWs ? JSON.parse(JSON.stringify(existingPropWs)) : null;

    if (!dbPersistReadOnlyReason) {
      createVaultSafetySnapshot(targetVault.vaultId, `pre_restore_${mode}`, preRestoreVaultSnapshot, preRestorePropWsSnapshot);
    }

    // Mutate only the staged clones until saveDatabase(db) succeeds
    const stagedVault: VaultData = JSON.parse(JSON.stringify(targetVault));
    const stagedPropWs = preRestorePropWsSnapshot ? JSON.parse(JSON.stringify(preRestorePropWsSnapshot)) : null;

    function applyCollection(
      vaultKey: keyof VaultData,
      subKey: string,
      incomingList: any[],
      modName: string
    ) {
      if (!shouldProcess(modName)) return;

      // Double-verify every record passes schema validation before mutating stagedVault
      for (let i = 0; i < incomingList.length; i++) {
        const recCheck = validateRecord(subKey, incomingList[i]);
        if (!recCheck.valid) {
          throw new Error(`Backup record validation failed in ${subKey}[${incomingList[i]?.id || i}]: ${recCheck.reason}`);
        }
      }

      const validIncoming = incomingList;
      const existingList = Array.isArray(stagedVault[vaultKey]) ? (stagedVault[vaultKey] as any[]) : [];

      if (mode === 'replace') {
        (stagedVault as any)[vaultKey] = validIncoming;
        restoredSummary[subKey] = {
          inserted: validIncoming.length,
          updated: 0,
          preserved: 0,
          total: validIncoming.length
        };
      } else {
        // Non-destructive deduplication merge (keyed by id || timestamp so notifications deduplicate safely)
        const existingMap = new Map<string, any>();
        existingList.forEach(item => {
          const k = item && (item.id || item.timestamp);
          if (k) existingMap.set(String(k), item);
        });

        let inserted = 0;
        let updated = 0;

        validIncoming.forEach(item => {
          const id = String(item.id || item.timestamp);
          if (existingMap.has(id)) {
            const merged = { ...existingMap.get(id), ...item };
            existingMap.set(id, merged);
            updated++;
          } else {
            existingMap.set(id, item);
            inserted++;
          }
        });

        const mergedArray = Array.from(existingMap.values());
        (stagedVault as any)[vaultKey] = mergedArray;

        restoredSummary[subKey] = {
          inserted,
          updated,
          preserved: Math.max(0, existingList.length - updated),
          total: mergedArray.length
        };
      }
    }

    // 1. Financial
    applyCollection('transactions', 'transactions', modules.financial.transactions, 'financial');
    applyCollection('accounts', 'accounts', modules.financial.accounts, 'financial');
    applyCollection('accountTransfers', 'transfers', modules.financial.transfers, 'financial');
    applyCollection('installmentPlans', 'installmentPlans', modules.financial.installmentPlans || [], 'financial');

    if (shouldProcess('financial')) {
      if (mode === 'replace') {
        stagedVault.deletedTransactionIds = [];
        stagedVault.deletedTransferIds = [];
      } else {
        const restoredTxnSet = new Set((stagedVault.transactions || []).map((t: any) => t && t.id ? String(t.id) : '').filter(Boolean));
        const restoredTrSet = new Set((stagedVault.accountTransfers || []).map((tr: any) => tr && tr.id ? String(tr.id) : '').filter(Boolean));
        if (Array.isArray(stagedVault.deletedTransactionIds)) {
          stagedVault.deletedTransactionIds = stagedVault.deletedTransactionIds.filter((id) => !restoredTxnSet.has(String(id)));
        }
        if (Array.isArray(stagedVault.deletedTransferIds)) {
          stagedVault.deletedTransferIds = stagedVault.deletedTransferIds.filter((id) => !restoredTrSet.has(String(id)));
        }
      }
    }

    // 2. Budgets & Allocations
    if (shouldProcess('budgets')) {
      if (modules.budgets.limits) {
        if (mode === 'replace' || !stagedVault.budgetLimits) {
          stagedVault.budgetLimits = modules.budgets.limits;
        } else {
          stagedVault.budgetLimits = { ...stagedVault.budgetLimits, ...modules.budgets.limits };
        }
      } else if (mode === 'replace') {
        stagedVault.budgetLimits = { income: 0, expense: 0 };
      }

      if (modules.budgets.allocationsMode) {
        stagedVault.allocationsMode = modules.budgets.allocationsMode;
      } else if (mode === 'replace') {
        stagedVault.allocationsMode = 'envelope';
      }

      if (modules.budgets.allocationsMonth) {
        stagedVault.allocationsMonth = modules.budgets.allocationsMonth;
      } else if (mode === 'replace') {
        stagedVault.allocationsMonth = '';
      }

      if (Array.isArray(modules.budgets.customCategories) && modules.budgets.customCategories.length > 0) {
        if (mode === 'replace' || !stagedVault.customCategories) {
          stagedVault.customCategories = modules.budgets.customCategories;
        } else {
          const catMap = new Map();
          (stagedVault.customCategories || []).forEach((c: any) => { if (c && (c.name || c.id)) catMap.set(c.id || c.name, c); });
          modules.budgets.customCategories.forEach((c: any) => { if (c && (c.name || c.id)) catMap.set(c.id || c.name, c); });
          stagedVault.customCategories = Array.from(catMap.values());
        }
      } else if (mode === 'replace') {
        stagedVault.customCategories = [];
      }

      if (Array.isArray(modules.budgets.customSubcategories) && modules.budgets.customSubcategories.length > 0) {
        if (mode === 'replace' || !stagedVault.customSubcategories) {
          stagedVault.customSubcategories = modules.budgets.customSubcategories;
        } else {
          const subMap = new Map();
          (stagedVault.customSubcategories || []).forEach((s: any, idx: number) => {
            const key = (s && typeof s === 'object' ? (s.id || s.name) : s) || idx;
            subMap.set(String(key), s);
          });
          modules.budgets.customSubcategories.forEach((s: any, idx: number) => {
            const key = (s && typeof s === 'object' ? (s.id || s.name) : s) || `inc_${idx}`;
            subMap.set(String(key), s);
          });
          stagedVault.customSubcategories = Array.from(subMap.values());
        }
      } else if (mode === 'replace') {
        stagedVault.customSubcategories = [];
      }

      if (isPlainObject(modules.budgets.categoryIconOverrides) && Object.keys(modules.budgets.categoryIconOverrides).length > 0) {
        stagedVault.categoryIconOverrides = mode === 'replace' || !isPlainObject(stagedVault.categoryIconOverrides)
          ? { ...modules.budgets.categoryIconOverrides }
          : { ...stagedVault.categoryIconOverrides, ...modules.budgets.categoryIconOverrides };
      } else if (mode === 'replace') {
        stagedVault.categoryIconOverrides = {};
      }
    }

    // 3. Inventory, Pharmacy Stock, Medical File, Spare Parts & Hidden Items
    applyCollection('stockData', 'stockData', modules.inventory.stockData, 'inventory');
    applyCollection('pharmacyData', 'pharmacyData', modules.inventory.pharmacyData, 'inventory');
    applyCollection('medicalCases', 'medicalCases', modules.inventory.medicalCases || [], 'inventory');
    applyCollection('medicalDeductionLogs', 'medicalDeductionLogs', modules.inventory.medicalDeductionLogs || [], 'inventory');
    if (shouldProcess('inventory') || shouldProcess('parts')) {
      applyCollection('spareParts', 'spareParts', modules.inventory.spareParts || [], shouldProcess('parts') && !shouldProcess('inventory') ? 'parts' : 'inventory');
      applyCollection('hiddenItems', 'hiddenItems', modules.inventory.hiddenItems || [], shouldProcess('parts') && !shouldProcess('inventory') ? 'parts' : 'inventory');
      const hiddenIdSet = new Set((stagedVault.hiddenItems || []).map((h: any) => String(h?.id || '')).filter(Boolean));
      if (hiddenIdSet.size > 0) {
        (stagedVault.stockData || []).forEach((item: any) => { if (item && hiddenIdSet.has(String(item.id))) item.isHidden = true; });
        (stagedVault.pharmacyData || []).forEach((item: any) => { if (item && hiddenIdSet.has(String(item.id))) item.isHidden = true; });
        (stagedVault.spareParts || []).forEach((item: any) => { if (item && hiddenIdSet.has(String(item.id))) item.isHidden = true; });
      }
    }

    // 4. Vehicles, Fuel & Maintenance
    applyCollection('vehicles', 'vehicles', modules.fleet.vehicles, 'fleet');
    applyCollection('fuels', 'fuels', modules.fleet.fuels, 'fleet');
    applyCollection('maint', 'maint', modules.fleet.maint, 'fleet');

    // 5. Rental Properties, Contracts, Tenants, Receipts, Deposit Deductions & Suite Config
    applyCollection('rentalProperties', 'rentalProperties', modules.rentals.properties, 'rentals');
    applyCollection('rentalContracts', 'rentalContracts', modules.rentals.contracts, 'rentals');
    applyCollection('rentalTenants', 'rentalTenants', modules.rentals.tenants || [], 'rentals');
    applyCollection('rentalReceipts', 'rentalReceipts', modules.rentals.receipts || [], 'rentals');
    applyCollection('rentalDepositDeductions', 'rentalDepositDeductions', modules.rentals.depositDeductions || [], 'rentals');
    applyCollection('rentalNotifications', 'rentalNotifications', modules.rentals.notifications, 'rentals');
    if (shouldProcess('rentals')) {
      if (modules.rentals.notificationConfig) {
        stagedVault.rentalNotificationConfig = modules.rentals.notificationConfig;
      } else if (mode === 'replace') {
        stagedVault.rentalNotificationConfig = {};
      }

      if (modules.rentals.suiteConfig !== undefined && modules.rentals.suiteConfig !== null) {
        stagedVault.rentalSuiteConfig = mode === 'replace' || !stagedVault.rentalSuiteConfig
          ? modules.rentals.suiteConfig
          : { ...stagedVault.rentalSuiteConfig, ...modules.rentals.suiteConfig };
      } else if (mode === 'replace') {
        stagedVault.rentalSuiteConfig = null;
      }

      if (stagedPropWs) {
        if (Array.isArray(stagedVault.rentalTenants)) {
          stagedPropWs.tenants = mode === 'replace'
            ? [...stagedVault.rentalTenants]
            : mergeBackupCollections(stagedVault.rentalTenants, stagedPropWs.tenants || []);
        }
        if (Array.isArray(stagedVault.rentalReceipts)) {
          stagedPropWs.receipts = mode === 'replace'
            ? [...stagedVault.rentalReceipts]
            : mergeBackupCollections(stagedVault.rentalReceipts, stagedPropWs.receipts || []);
        }
        if (stagedVault.rentalSuiteConfig && isPlainObject(stagedVault.rentalSuiteConfig)) {
          if (isPlainObject(stagedVault.rentalSuiteConfig.landlord)) {
            stagedPropWs.landlord = { ...(stagedPropWs.landlord || {}), ...stagedVault.rentalSuiteConfig.landlord };
          }
          if (isPlainObject(stagedVault.rentalSuiteConfig.template)) {
            stagedPropWs.template = { ...(stagedPropWs.template || {}), ...stagedVault.rentalSuiteConfig.template };
          }
          if (isPlainObject(stagedVault.rentalSuiteConfig.contractTemplate)) {
            stagedPropWs.contractTemplate = { ...(stagedPropWs.contractTemplate || {}), ...stagedVault.rentalSuiteConfig.contractTemplate };
          }
        }
        stagedPropWs.updatedAt = new Date().toISOString();
      }
    }

    // 6. Settings & Profile (Sanitized so backed-up profile fields cannot escalate roles or inject secrets)
    if (shouldProcess('settings')) {
      if (modules.settings.userProfile) {
        stagedVault.profileUser = buildSafeUserProfile(user, modules.settings.userProfile);
      } else if (mode === 'replace') {
        delete stagedVault.profileUser;
      }
      if (modules.settings.theme || modules.settings.autoSync !== null) {
        stagedVault.userSettings = {
          ...(mode === 'replace' ? {} : (stagedVault.userSettings || {})),
          theme: modules.settings.theme || (mode === 'replace' ? 'system' : stagedVault.userSettings?.theme),
          autoSync: modules.settings.autoSync !== null ? modules.settings.autoSync : (mode === 'replace' ? true : stagedVault.userSettings?.autoSync)
        };
      } else if (mode === 'replace') {
        stagedVault.userSettings = { theme: 'system', autoSync: true };
      }
      if (Array.isArray(modules.settings.familyMembers) && modules.settings.familyMembers.length > 0) {
        if (mode === 'replace' || !Array.isArray(stagedVault.medicalFamilyMembers)) {
          stagedVault.medicalFamilyMembers = modules.settings.familyMembers;
        } else {
          stagedVault.medicalFamilyMembers = mergeBackupCollections(
            stagedVault.medicalFamilyMembers,
            modules.settings.familyMembers
          );
        }
      } else if (mode === 'replace') {
        stagedVault.medicalFamilyMembers = [];
      }
    }

    stagedVault.revision = Number(targetVault.revision || 0) + 1;
    stagedVault.updatedAt = new Date().toISOString();

    // Prepare audit log entry BEFORE saveDatabase(db)
    if (!db.auditLog) db.auditLog = [];
    const prevAuditLog = [...db.auditLog];
    db.auditLog.unshift({
      id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
      timestamp: new Date().toISOString(),
      adminEmail: user.email,
      action: 'BACKUP_RESTORED',
      category: 'security',
      details: `Backup restored into vault ${stagedVault.vaultId} using mode "${mode}". Processed modules: ${selected.join(', ')}.`,
      metadata: {
        mode,
        selectedModules: selected,
        sourceOrg: validation.sourceOrganization,
        detectedVersion: validation.detectedVersion,
        classification: validation.classification,
        integrityStatus: validation.integrityStatus,
        checksumVerified: validation.checksumVerified,
        restoredSummary
      }
    });
    if (db.auditLog.length > 250) {
      db.auditLog = db.auditLog.slice(0, 250);
    }

    // Commit staged vault & property workspace cleanly
    db.vaults[stagedVault.vaultId] = stagedVault;
    if (stagedPropWs) {
      db.propertyWorkspaces[stagedVault.vaultId] = stagedPropWs;
    }

    const saved = saveDatabase(db);
    if (!saved) {
      // Atomic rollback of in-memory state if persistence fails
      db.auditLog = prevAuditLog;
      if (existedInDb) {
        db.vaults[stagedVault.vaultId] = preRestoreVaultSnapshot;
      } else {
        delete db.vaults[stagedVault.vaultId];
      }
      if (preRestorePropWsSnapshot) {
        db.propertyWorkspaces[stagedVault.vaultId] = preRestorePropWsSnapshot;
      } else {
        delete db.propertyWorkspaces[stagedVault.vaultId];
      }
      throw new Error('Failed to persist restored backup to disk storage; pre-restore vault state preserved.');
    }

    // Keep caller reference synchronized with stagedVault
    Object.keys(targetVault).forEach((k) => delete (targetVault as any)[k]);
    Object.assign(targetVault, stagedVault);

    return {
      ok: true,
      mode,
      vaultId: targetVault.vaultId,
      revision: targetVault.revision,
      updatedAt: targetVault.updatedAt,
      validation,
      restoredSummary
    };
  }

  // 1. Export Backup (Complete Snapshot or Single Module)
  app.get('/api/backup/export', (req, res) => {
    try {
      const vaultId = String(req.query.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
      const user = requireVaultAccess(req, res, vaultId, 'export');
      if (!user) return;

      const vault = db.vaults[vaultId] || {
        vaultId,
        revision: 0,
        updatedAt: new Date().toISOString(),
        transactions: [],
        accounts: [],
        accountTransfers: []
      };

      const moduleFilter = String(req.query.module || 'all').trim();
      const envelope = buildBackupEnvelope(vault, user, moduleFilter);

      if (!db.auditLog) db.auditLog = [];
      db.auditLog.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: new Date().toISOString(),
        adminEmail: user.email,
        action: 'BACKUP_EXPORTED',
        category: 'security',
        details: `Exported ${moduleFilter} backup envelope for vault ${vaultId} (${envelope.summary.totalRecords} record(s)).`,
        metadata: { vaultId, moduleFilter, checksum: envelope.checksum, totalRecords: envelope.summary.totalRecords }
      });
      if (db.auditLog.length > 250) db.auditLog = db.auditLog.slice(0, 250);
      saveDatabase(db);

      res.setHeader('Content-Disposition', `attachment; filename="forecaster_backup_${vaultId}_${moduleFilter}_${new Date().toISOString().slice(0, 10)}.json"`);
      res.json({
        ok: true,
        backup: envelope
      });
    } catch (err: any) {
      console.error('[Backup Export Error]', err);
      res.status(500).json({ ok: false, error: 'Backup export failed: ' + err.message });
    }
  });

  // 2. Pre-flight Validation & Diagnostics Endpoint
  app.post('/api/backup/validate', (req, res) => {
    try {
      const vaultId = String(req.body?.vaultId || req.query?.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
      const user = requireVaultAccess(req, res, vaultId, 'export');
      if (!user) return;

      const vault = db.vaults[vaultId] || {
        vaultId,
        revision: 0,
        updatedAt: new Date().toISOString(),
        transactions: [],
        accounts: [],
        accountTransfers: []
      };

      const rawPayload = req.body?.backupData !== undefined ? req.body.backupData : req.body;
      if (!isPlainObject(rawPayload)) {
        return res.status(400).json({ ok: false, error: 'Invalid backup payload: Body must contain valid backupData object.' });
      }

      const report = validateBackupPayload(rawPayload, vault, user);
      res.json(report);
    } catch (err: any) {
      console.error('[Backup Validate Error]', err);
      res.status(400).json({ ok: false, error: 'Validation failed: ' + err.message });
    }
  });

  // 3. Complete & Modular Restore with Deduplication Endpoint
  app.post('/api/backup/restore', (req, res) => {
    try {
      const vaultId = String(req.body?.vaultId || req.query?.vaultId || DEFAULT_VAULT_ID).trim().toLowerCase();
      const user = requireVaultAccess(req, res, vaultId, 'restore');
      if (!user) return;

      const rawPayload = req.body?.backupData !== undefined ? req.body.backupData : req.body;
      if (!isPlainObject(rawPayload)) {
        return res.status(400).json({ ok: false, error: 'Invalid backup payload: Body must contain valid backupData object.' });
      }

      const existingVault = db.vaults[vaultId];
      const targetVaultForValidation = existingVault || {
        vaultId,
        revision: 0,
        updatedAt: new Date().toISOString(),
        transactions: [],
        accounts: [],
        accountTransfers: []
      };

      const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
      const selectedModules = Array.isArray(req.body?.selectedModules) ? req.body.selectedModules : (req.body?.module ? [req.body.module] : ['all']);

      const result = executeBackupRestore(rawPayload, targetVaultForValidation, user, { mode, selectedModules });
      const committedVault = db.vaults[vaultId] || targetVaultForValidation;

      res.json({
        ok: true,
        message: `Backup restoration complete (${mode} mode).`,
        result,
        vault: committedVault
      });
    } catch (err: any) {
      console.error('[Backup Restore Error]', err);
      res.status(400).json({ ok: false, error: 'Restoration failed: ' + err.message });
    }
  });

  /* -------------------------------------------------------------------------
   * MAIN ADMIN CONTROL PANEL API (Exclusively for Master System Administrator)
   * Full authority over Website, Desktop & Mobile deployments, live updates,
   * feature flags, user management, telemetry, and audit logs.
   * ------------------------------------------------------------------------- */
  
  function requireMainAdmin(req: express.Request, res: express.Response): UserRecord | null {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      res.status(401).json({ ok: false, error: 'Authentication required. Please sign in as Main Admin.' });
      return null;
    }

    const user = resolveTokenUser(token);
    if (!user) {
      res.status(401).json({ ok: false, error: 'User session not found or expired.' });
      return null;
    }

    if (user.isDemo) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Demo accounts cannot access administrator operations.' });
      return null;
    }

    const isMaster = (!!user.isMainAdmin || user.role === 'main_admin') && !user.isDemo;
    if (!isMaster) {
      res.status(403).json({ ok: false, error: 'Access forbidden: Full Main Administrator privileges required.' });
      return null;
    }

    return user;
  }

  // Guarded initial administrator provisioning endpoint (fails closed once an administrator exists)
  app.post('/api/admin/provision', (req, res) => {
    try {
      const caller = getAuthenticatedUser(req, res);
      if (!caller) return;

      if (caller.isDemo || (!caller.isMainAdmin && caller.role !== 'main_admin')) {
        return res.status(403).json({
          ok: false,
          error: 'Access forbidden: Unauthorized users cannot provision administrator accounts.'
        });
      }

      if (hasNonDemoMainAdmin(db)) {
        return res.status(409).json({
          ok: false,
          error: 'Administrator provisioning is permanently disabled because an administrator account already exists.'
        });
      }

      const { email, password } = req.body || {};
      const result = provisionInitialAdministrator(db, email, password);
      if (!result.provisioned) {
        return res.status(400).json({ ok: false, error: result.reason || 'Administrator provisioning rejected.' });
      }

      saveDatabase(db);
      return res.status(201).json({
        ok: true,
        message: 'Initial administrator account provisioned securely.',
        adminUserId: result.adminUserId
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Main-Admin Encrypted SMTP Configuration Endpoint (fallback when hosting Secrets UI is unavailable)
  app.post('/api/admin/email/config', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const body = req.body || {};
      if (!db.systemConfig) db.systemConfig = {} as any;

      if (body.enabled === false) {
        delete db.systemConfig!.smtpSettings;
        logAdminAction(admin.email, 'EMAIL_CONFIG_UPDATED', 'security', 'Cleared admin-configured SMTP settings.');
        saveDatabase(db);
        return res.json({
          ok: true,
          message: 'Stored SMTP configuration cleared.',
          emailStatus: getSafeEmailStatus()
        });
      }

      const host = String(body.host || '').trim();
      const port = parseInt(String(body.port || '465'), 10);
      const secure = typeof body.secure === 'boolean' ? body.secure : port === 465;
      const user = String(body.user || '').trim();
      const fromInput = String(body.from || '').trim();
      let rawPass = typeof body.pass === 'string' ? body.pass : '';

      if (!host || !/^[a-zA-Z0-9.-]+$/.test(host)) {
        return res.status(400).json({ ok: false, error: 'Please enter a valid SMTP host (e.g. smtp.gmail.com).' });
      }
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return res.status(400).json({ ok: false, error: 'SMTP port must be between 1 and 65535 (465 or 587 recommended).' });
      }
      if (!user) {
        return res.status(400).json({ ok: false, error: 'SMTP username / sending email address is required.' });
      }

      if (host.toLowerCase().includes('gmail.com')) {
        rawPass = rawPass.replace(/\s+/g, '');
      } else {
        rawPass = rawPass.replace(/^[\r\n]+|[\r\n]+$/g, '');
      }

      let resolvedPass = rawPass;
      if (!resolvedPass) {
        const existing = db.systemConfig?.smtpSettings;
        if (existing && existing.host === host && existing.user === user && existing.encryptedPass) {
          resolvedPass = decryptSmtpPassword(existing);
        }
      }

      if (!resolvedPass) {
        return res.status(400).json({ ok: false, error: 'SMTP App Password / Secret is required.' });
      }

      const sealed = encryptSmtpPassword(resolvedPass);
      const from = fromInput || `Forecaster Pro <${user}>`;
      db.systemConfig!.smtpSettings = {
        enabled: true,
        host,
        port,
        secure,
        user,
        from,
        encryptedPass: sealed.encryptedPass,
        iv: sealed.iv,
        authTag: sealed.authTag,
        updatedAt: new Date().toISOString(),
        updatedBy: admin.email
      };

      logAdminAction(
        admin.email,
        'EMAIL_CONFIG_UPDATED',
        'security',
        `Saved encrypted Standard Authenticated SMTP settings (${host}:${port}, secure=${secure})`
      );
      saveDatabase(db);

      return res.json({
        ok: true,
        message: 'Authenticated SMTP settings encrypted and saved.',
        emailStatus: getSafeEmailStatus()
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: sanitizeEmailErrorMessage(err) });
    }
  });

  // Main-Admin SMTP / Outbound Email Transport Verification Endpoint (never exposes credentials)
  app.post('/api/admin/email/verify', async (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const provider = getEmailTransportProvider();
      if (provider === 'none') {
        return res.status(400).json({
          ok: false,
          configured: false,
          provider: 'none',
          verified: false,
          error: 'No outbound SMTP or Resend email transport is configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS (or RESEND_API_KEY) and restart or republish.'
        });
      }

      const sendTest = req.body?.sendTest === true;
      const targetEmail = (typeof req.body?.to === 'string' && req.body.to.trim()
        ? req.body.to.trim().toLowerCase()
        : admin.email
      ).toLowerCase();

      if (sendTest && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        return res.status(400).json({
          ok: false,
          configured: true,
          provider,
          verified: false,
          error: 'Invalid recipient email address for test delivery.'
        });
      }

      if (provider === 'smtp') {
        const { transporter, host, port, secure, fromAddress } = createSmtpTransporter();
        try {
          await transporter.verify();
          let testSent = false;
          if (sendTest) {
            await transporter.sendMail({
              from: fromAddress,
              to: targetEmail,
              subject: 'Forecaster Pro - Standard SMTP Verification Successful',
              text: `Outbound SMTP transport (${host}:${port}, TLS=${secure ? 'Direct TLS' : 'STARTTLS'}) was verified by ${admin.email} at ${new Date().toISOString()}.`,
              html: `<div style="font-family:sans-serif;max-width:540px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin-top:0;color:#0f172a;">SMTP Transport Verified</h2><p>Outbound authenticated SMTP delivery is active for <strong>Forecaster Pro</strong> (${host}:${port}, TLS=${secure ? 'Direct TLS' : 'STARTTLS'}).</p><p style="font-size:12px;color:#64748b;">Verified by ${admin.email} at ${new Date().toISOString()}.</p></div>`
            });
            testSent = true;
          }

          logAdminAction(
            admin.email,
            'EMAIL_TRANSPORT_VERIFIED',
            'security',
            `Verified SMTP transport (${host}:${port}, secure=${secure}${testSent ? ', test email dispatched' : ''})`
          );
          saveDatabase(db);

          return res.json({
            ok: true,
            configured: true,
            provider: 'smtp',
            verified: true,
            host,
            port,
            secure,
            testSent
          });
        } catch (err: any) {
          const cleanErr = sanitizeEmailErrorMessage(err);
          console.error('[Admin SMTP Verify Error]', cleanErr);
          return res.status(502).json({
            ok: false,
            configured: true,
            provider: 'smtp',
            verified: false,
            host,
            port,
            secure,
            error: cleanErr
          });
        }
      }

      // provider === 'resend'
      let testSent = false;
      if (sendTest) {
        const dispatch = await dispatchOutboundEmail({
          to: targetEmail,
          subject: 'Forecaster Pro - Outbound Email Verification Successful',
          text: `Outbound Resend API transport was verified by ${admin.email} at ${new Date().toISOString()}.`,
          html: `<div style="font-family:sans-serif;max-width:540px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin-top:0;color:#0f172a;">Resend Transport Verified</h2><p>Outbound Resend email delivery is active for <strong>Forecaster Pro</strong>.</p></div>`
        });
        if (!dispatch.sent) {
          return res.status(502).json({
            ok: false,
            configured: true,
            provider: 'resend',
            verified: false,
            error: dispatch.error || 'Resend test delivery failed.'
          });
        }
        testSent = true;
      }

      logAdminAction(
        admin.email,
        'EMAIL_TRANSPORT_VERIFIED',
        'security',
        `Resend email transport verified${testSent ? ' (test email dispatched)' : ''}`
      );
      saveDatabase(db);

      return res.json({
        ok: true,
        configured: true,
        provider: 'resend',
        verified: true,
        testSent
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: sanitizeEmailErrorMessage(err) });
    }
  });

  // 1. Get complete Admin Dashboard data
  app.get('/api/admin/dashboard', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const nowTs = Date.now();
      const sessionCountsByUser: Record<string, number> = {};
      Object.values(db.tokens || {}).forEach((rec: any) => {
        if (rec && typeof rec === 'object' && rec.userId && (!rec.expiresAt || nowTs < rec.expiresAt)) {
          sessionCountsByUser[rec.userId] = (sessionCountsByUser[rec.userId] || 0) + 1;
        }
      });

      const usersList = Object.values(db.users || {}).map(u => {
        const vault = u.vaultId ? db.vaults[u.vaultId] : null;
        const isLocked = Boolean(u.lockoutUntil && nowTs < u.lockoutUntil);
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          tier: u.tier,
          isPrimary: !!u.isPrimary,
          isDemo: !!u.isDemo,
          isMainAdmin: !u.isDemo && (!!u.isMainAdmin || u.role === 'main_admin'),
          status: u.status || 'active',
          isLocked,
          lockoutUntil: isLocked ? u.lockoutUntil : undefined,
          failedLoginAttempts: u.failedLoginAttempts || 0,
          mustChangePassword: !!u.mustChangePassword,
          activeSessionsCount: sessionCountsByUser[u.id] || 0,
          parentId: u.parentId,
          vaultId: u.vaultId,
          createdAt: u.createdAt,
          lastLogin: u.lastLogin,
          transactionCount: vault ? (vault.transactions?.length || 0) : 0,
          accountCount: vault ? (vault.accounts?.length || 0) : 0
        };
      });

      const totalVaults = Object.keys(db.vaults || {}).length;
      const totalTxns = Object.values(db.vaults || {}).reduce((sum, v) => sum + (v.transactions?.length || 0), 0);
      const totalAccs = Object.values(db.vaults || {}).reduce((sum, v) => sum + (v.accounts?.length || 0), 0);
      let dbSizeBytes = 0;
      try {
        if (fs.existsSync(DB_FILE)) dbSizeBytes = fs.statSync(DB_FILE).size;
      } catch (e) {}

      let attachmentsDiskCount = 0;
      let attachmentsDiskBytes = 0;
      try {
        if (fs.existsSync(ATTACHMENTS_ROOT)) {
          const walkStack = [ATTACHMENTS_ROOT];
          while (walkStack.length > 0) {
            const curDir = walkStack.pop()!;
            const entries = fs.readdirSync(curDir, { withFileTypes: true });
            for (const entry of entries) {
              const full = path.resolve(curDir, entry.name);
              if (!full.startsWith(ATTACHMENTS_ROOT + path.sep)) continue;
              if (entry.isDirectory()) {
                walkStack.push(full);
              } else if (entry.isFile() && entry.name.endsWith('.json')) {
                attachmentsDiskCount++;
                try { attachmentsDiskBytes += fs.statSync(full).size; } catch (_) {}
              }
            }
          }
        }
      } catch (_) {}

      res.json({
        ok: true,
        admin: {
          name: admin.name,
          email: admin.email,
          role: admin.role,
          tier: admin.tier,
          isMainAdmin: true
        },
        systemConfig: getSanitizedSystemConfig(db.systemConfig),
        emailStatus: getSafeEmailStatus(),
        environmentStatus: {
          demoModeEnabled: isDemoModeEnabled(),
          emailConfigured: isEmailTransportConfigured(),
          recoveryEnvSet: Boolean((process.env.ADMIN_RECOVERY_PASSWORD || '').trim()),
          registrationsAllowed: db.systemConfig?.featureFlags?.allowNewRegistrations !== false,
          maintenanceActive: !!db.systemConfig?.maintenanceMode?.enabled,
          auditLogCount: (db.auditLog || []).length
        },
        telemetry: {
          uptimeSeconds: Math.floor(process.uptime()),
          serverStartedAt: db.systemConfig?.telemetry?.serverStartedAt || new Date().toISOString(),
          totalUsers: usersList.length,
          totalVaults,
          totalTransactions: totalTxns,
          totalAccounts: totalAccs,
          activeTokensCount: Object.keys(db.tokens || {}).length,
          outboxCount: (db.outbox || []).length,
          dbSizeBytes,
          attachmentsDiskCount,
          attachmentsDiskBytes,
          memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          nodeVersion: process.version,
          platform: process.platform
        },
        users: usersList,
        auditLogs: (db.auditLog || []).slice(0, 80),
        outbox: (db.outbox || []).slice(0, 25)
      });
    } catch (err: any) {
      console.error('[Admin Dashboard Error]', err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 2. Update System Config (Maintenance, Broadcast, Feature Flags)
  app.post('/api/admin/config', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const { maintenanceMode, broadcastNotice, featureFlags } = req.body || {};
      if (!db.systemConfig) db.systemConfig = {} as any;

      if (maintenanceMode) {
        db.systemConfig!.maintenanceMode = {
          ...db.systemConfig!.maintenanceMode,
          ...maintenanceMode
        };
        logAdminAction(admin.email, 'MAINTENANCE_MODE_UPDATED', 'maintenance', 
          `Maintenance mode set to ${maintenanceMode.enabled ? 'ACTIVE' : 'INACTIVE'}. Affected: ${(maintenanceMode.affectedPlatforms || []).join(', ')}`);
      }

      if (broadcastNotice) {
        const allowedNoticeTypes = ['info', 'warning', 'success', 'urgent'];
        const cleanType = allowedNoticeTypes.includes(broadcastNotice.type)
          ? broadcastNotice.type
          : (db.systemConfig!.broadcastNotice?.type || 'info');
        db.systemConfig!.broadcastNotice = {
          ...db.systemConfig!.broadcastNotice,
          ...broadcastNotice,
          type: cleanType,
          updatedAt: new Date().toISOString()
        };
        logAdminAction(admin.email, 'BROADCAST_NOTICE_UPDATED', 'platform_release',
          `Broadcast banner ${broadcastNotice.enabled ? 'ENABLED' : 'DISABLED'} (${cleanType}): "${broadcastNotice.message || ''}"`);
      }

      if (featureFlags) {
        db.systemConfig!.featureFlags = {
          ...db.systemConfig!.featureFlags,
          ...featureFlags
        };
        logAdminAction(admin.email, 'FEATURE_FLAGS_UPDATED', 'feature_flag',
          `System feature flags updated: ${Object.keys(featureFlags).join(', ')}`);
      }

      saveDatabase(db);
      res.json({ ok: true, message: 'System configuration updated successfully.', systemConfig: getSanitizedSystemConfig(db.systemConfig) });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 3. Push a New App Release / Update across Web, Desktop, Mobile
  app.post('/api/admin/release', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const { targetPlatform, version, minSupportedVersion, channel, releaseNotes, forceUpdateRequired, downloadUrl, broadcastUpdate } = req.body || {};

      if (!version || typeof version !== 'string') {
        return res.status(400).json({ ok: false, error: 'Valid version string (e.g. 2.5.1) is required.' });
      }

      const cleanVersion = version.trim();
      const platformsToUpdate: ('web' | 'desktop' | 'mobile')[] = 
        targetPlatform === 'all' 
          ? ['web', 'desktop', 'mobile'] 
          : (['web', 'desktop', 'mobile'].includes(targetPlatform) ? [targetPlatform] : ['web']);

      const notesList: string[] = Array.isArray(releaseNotes) 
        ? releaseNotes 
        : (typeof releaseNotes === 'string' ? releaseNotes.split('\n').map(s => s.trim()).filter(Boolean) : []);

      platformsToUpdate.forEach(p => {
        if (!db.systemConfig!.platforms) db.systemConfig!.platforms = {} as any;
        const current = db.systemConfig!.platforms[p] || {
          version: '2.5.0',
          minSupportedVersion: '2.0.0',
          channel: 'production',
          lastReleasedAt: new Date().toISOString(),
          releaseNotes: [],
          forceUpdateRequired: false,
          updateStatus: 'current'
        };

        db.systemConfig!.platforms[p] = {
          ...current,
          version: cleanVersion,
          minSupportedVersion: minSupportedVersion ? String(minSupportedVersion).trim() : current.minSupportedVersion,
          channel: channel || current.channel || 'production',
          lastReleasedAt: new Date().toISOString(),
          releaseNotes: notesList.length > 0 ? notesList : current.releaseNotes,
          forceUpdateRequired: forceUpdateRequired !== undefined ? !!forceUpdateRequired : current.forceUpdateRequired,
          downloadUrl: downloadUrl || current.downloadUrl,
          updateStatus: 'current'
        };
      });

      if (broadcastUpdate) {
        db.systemConfig!.broadcastNotice = {
          enabled: true,
          type: 'success',
          message: `🚀 Forecaster Pro v${cleanVersion} is now live across ${platformsToUpdate.map(p => p.toUpperCase()).join(' & ')}!`,
          linkUrl: downloadUrl || '',
          updatedAt: new Date().toISOString()
        };
      }

      logAdminAction(admin.email, 'PLATFORM_RELEASE_DEPLOYED', 'platform_release',
        `Deployed release v${cleanVersion} to [${platformsToUpdate.join(', ')}] on channel "${channel || 'production'}". Force Update: ${!!forceUpdateRequired}`);

      saveDatabase(db);
      res.json({
        ok: true,
        message: `Version v${cleanVersion} successfully deployed to ${platformsToUpdate.join(', ')}.`,
        platforms: db.systemConfig!.platforms
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 4. Update User Account (Role, Tier, Status, Password)
  app.post('/api/admin/users/:userId/update', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const targetId = req.params.userId;
      const targetUser = (db.users || {})[targetId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'User not found.' });
      }

      const { role, tier, status, newPassword, revokeSessions, unlockAccount, forcePasswordChange } = req.body || {};

      // Protection for Master Admin account
      const isTargetMaster = !targetUser.isDemo && (!!targetUser.isMainAdmin || targetUser.role === 'main_admin');
      if (isTargetMaster && (status === 'suspended' || (role && role !== 'main_admin'))) {
        return res.status(403).json({ ok: false, error: 'The Master App Admin account cannot be suspended or demoted.' });
      }

      if (role !== undefined && role !== null && role !== '') {
        if (role === 'main_admin' && !isTargetMaster) {
          return res.status(403).json({ ok: false, error: 'Promoting users to main_admin via user update is forbidden.' });
        }
        if (targetUser.isDemo && (role === 'owner' || role === 'main_admin')) {
          return res.status(403).json({ ok: false, error: 'Demo accounts cannot be granted owner or main_admin privileges.' });
        }
        const allowedManageRoles: UserRole[] = ['owner', 'manager', 'member', 'viewer'];
        if (!isTargetMaster && !allowedManageRoles.includes(role)) {
          return res.status(400).json({ ok: false, error: 'Invalid role specified.' });
        }
        if (!isTargetMaster) {
          targetUser.role = role;
        }
      }
      if (tier && typeof tier === 'string') {
        targetUser.tier = tier.trim();
      }
      if (status) {
        if (!['active', 'suspended'].includes(status)) {
          return res.status(400).json({ ok: false, error: 'Status must be active or suspended.' });
        }
        targetUser.status = status;
        if (status === 'suspended') {
          revokeUserSessions(targetUser.id);
        }
      }
      if (unlockAccount === true) {
        targetUser.failedLoginAttempts = 0;
        delete targetUser.lockoutUntil;
      }
      if (revokeSessions === true) {
        revokeUserSessions(targetUser.id);
      }
      if (forcePasswordChange === true) {
        targetUser.mustChangePassword = true;
      }
      if (newPassword !== undefined && String(newPassword).length > 0) {
        const pwdCheck = validateStrongPassword(String(newPassword));
        if (!pwdCheck.valid) {
          return res.status(400).json({ ok: false, error: pwdCheck.message });
        }
        revokeUserSessions(targetUser.id);
        const salt = crypto.randomBytes(16).toString('hex');
        targetUser.passwordHash = hashPassword(String(newPassword), salt);
        targetUser.salt = salt;
        targetUser.mustChangePassword = forcePasswordChange === true;
        delete targetUser.temporaryPassword;
      }

      logAdminAction(admin.email, 'USER_ACCOUNT_MANAGED', 'user_management',
        `Admin modified user ${targetUser.email} (Role: ${targetUser.role}, Tier: ${targetUser.tier}, Status: ${targetUser.status || 'active'}, Unlocked: ${unlockAccount === true}, RevokedSessions: ${revokeSessions === true || status === 'suspended'})`);

      saveDatabase(db);
      res.json({
        ok: true,
        message: `User ${targetUser.name} updated successfully.`,
        user: {
          id: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          role: targetUser.role,
          tier: targetUser.tier,
          status: targetUser.status || 'active',
          isLocked: Boolean(targetUser.lockoutUntil && Date.now() < targetUser.lockoutUntil),
          vaultId: targetUser.vaultId
        }
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 4b. Delete non-admin User Account cleanly
  app.delete('/api/admin/users/:userId', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const targetId = req.params.userId;
      const targetUser = (db.users || {})[targetId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'User not found.' });
      }

      const isTargetMaster = !targetUser.isDemo && (!!targetUser.isMainAdmin || targetUser.role === 'main_admin');
      if (isTargetMaster || targetUser.id === admin.id) {
        return res.status(403).json({ ok: false, error: 'The Master Administrator account cannot be deleted.' });
      }

      revokeUserSessions(targetUser.id);
      const deletedEmail = targetUser.email;
      const deletedVaultId = targetUser.vaultId;
      delete db.users![targetId];

      // Only delete isolated vault when explicitly requested AND no remaining users share it
      if (req.query.deleteVault === 'true' && deletedVaultId && deletedVaultId !== DEFAULT_VAULT_ID && deletedVaultId !== 'demo-showcase-vault') {
        const stillReferenced = Object.values(db.users || {}).some(u => u.vaultId === deletedVaultId);
        if (!stillReferenced) {
          delete db.vaults[deletedVaultId];
        }
      }

      logAdminAction(admin.email, 'USER_DELETED', 'user_management',
        `Admin removed account ${deletedEmail} (${targetId}).`);
      saveDatabase(db);

      return res.json({ ok: true, message: `Account ${deletedEmail} deleted.` });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 4c. Bulk Revoke All Non-Admin Sessions (retains calling Main Admin token)
  app.post('/api/admin/sessions/revoke-all', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const callerToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      let revokedCount = 0;
      if (db.tokens) {
        Object.keys(db.tokens).forEach(tok => {
          if (tok !== callerToken) {
            delete db.tokens![tok];
            revokedCount++;
          }
        });
      }

      logAdminAction(admin.email, 'BULK_SESSIONS_REVOKED', 'security',
        `Main Admin force-signed out ${revokedCount} active user session(s).`);
      saveDatabase(db);

      return res.json({
        ok: true,
        revokedCount,
        message: `Revoked ${revokedCount} active session(s) across all other clients.`
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 4d. Export Sanitized System Backup & Diagnostics (Main Admin only; strips all hashes, tokens, and SMTP secrets)
  app.get('/api/admin/system-export', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const sanitizedUsers = Object.values(db.users || {}).map(u => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        tier: u.tier,
        isPrimary: !!u.isPrimary,
        isDemo: !!u.isDemo,
        isMainAdmin: !u.isDemo && (!!u.isMainAdmin || u.role === 'main_admin'),
        status: u.status || 'active',
        vaultId: u.vaultId,
        createdAt: u.createdAt,
        lastLogin: u.lastLogin
      }));

      const snapshot = {
        format: 'forecaster-pro-admin-export',
        exportedAt: new Date().toISOString(),
        exportedBy: admin.email,
        systemConfig: getSanitizedSystemConfig(db.systemConfig),
        users: sanitizedUsers,
        vaults: db.vaults,
        outbox: (db.outbox || []).slice(0, 100),
        auditLog: (db.auditLog || []).slice(0, 200)
      };

      logAdminAction(admin.email, 'SYSTEM_EXPORT_DOWNLOADED', 'security',
        `Exported sanitized system diagnostics & vault snapshot (${sanitizedUsers.length} users, ${Object.keys(db.vaults || {}).length} vaults).`);
      saveDatabase(db);

      res.setHeader('Content-Disposition', `attachment; filename="forecaster_system_export_${new Date().toISOString().slice(0, 10)}.json"`);
      return res.json({ ok: true, export: snapshot });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 5. Reset User Vault Database (Transactional with pre-reset server snapshot & rollback)
  app.post('/api/admin/users/:userId/reset-vault', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const targetId = req.params.userId;
      const targetUser = (db.users || {})[targetId];
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: 'User not found.' });
      }

      if (!targetUser.vaultId) {
        return res.status(400).json({ ok: false, error: 'User does not have an assigned vault database.' });
      }

      const vault = db.vaults[targetUser.vaultId];
      const prevSnapshot = vault ? JSON.parse(JSON.stringify(vault)) : null;
      const prevAuditLen = (db.auditLog || []).length;

      if (vault) {
        if (!dbPersistReadOnlyReason) {
          createVaultSafetySnapshot(targetUser.vaultId, 'pre_admin_reset', prevSnapshot, db.propertyWorkspaces?.[targetUser.vaultId]);
        }
        vault.transactions = [];
        vault.accountTransfers = [];
        vault.revision = Number(vault.revision || 0) + 1;
        vault.updatedAt = new Date().toISOString();
      }

      if (!db.auditLog) db.auditLog = [];
      db.auditLog.unshift({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        timestamp: new Date().toISOString(),
        adminEmail: admin.email,
        action: 'USER_VAULT_RESET',
        category: 'user_management',
        details: `Admin cleared transaction records for user ${targetUser.email} (Vault: ${targetUser.vaultId})`
      });
      if (db.auditLog.length > 250) db.auditLog = db.auditLog.slice(0, 250);

      if (!saveDatabase(db)) {
        if (prevSnapshot) db.vaults[targetUser.vaultId] = prevSnapshot;
        if (db.auditLog.length > prevAuditLen) db.auditLog.shift();
        return res.status(500).json({ ok: false, error: 'Failed to persist vault reset to disk database.' });
      }

      res.json({ ok: true, message: `Vault ${targetUser.vaultId} for ${targetUser.name} has been reset.` });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 6. Assign Demo Data & Payment Accounts (Exclusively for Main Admin training & marketing)
  app.post('/api/admin/assign-demo-data', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const targetVaultId = req.body?.targetVaultId || admin.vaultId || DEFAULT_VAULT_ID;
      if (!db.vaults[targetVaultId]) {
        db.vaults[targetVaultId] = {
          vaultId: targetVaultId,
          updatedAt: new Date().toISOString(),
          transactions: [],
          accounts: [],
          accountTransfers: [],
          stockData: [],
          pharmacyData: [],
          budgetLimits: { income: 0, expense: 0 }
        };
      }

      const vault = db.vaults[targetVaultId];
      vault.transactions = [
        { id: 'tx_demo_1', date: '2026-07-01', description: 'Direct Deposit Monthly Salary (Demo)', category: 'Salary', type: 'income', amount: 3100.00, accountId: 'acc_demo_cib' },
        { id: 'tx_demo_2', date: '2026-07-02', description: 'Apartment Premium Rental Rent (Demo)', category: 'Rent', type: 'expense', amount: 800.00, accountId: 'acc_demo_cib' },
        { id: 'tx_demo_3', date: '2026-07-04', description: 'UI/UX Freelance App Project (Demo)', category: 'Freelance', type: 'income', amount: 400.00, accountId: 'acc_demo_wallet' },
        { id: 'tx_demo_4', date: '2026-07-05', description: 'Monthly Power Utility Bills (Demo)', category: 'Utilities', type: 'expense', amount: 150.00, accountId: 'acc_demo_cash' }
      ];
      vault.accounts = [
        { id: 'acc_demo_cash', type: 'cash', label: '💵 Sample Cash Wallet (Demo)', initialBalance: 1500, createdAt: new Date().toISOString() },
        { id: 'acc_demo_cib', type: 'card', label: '💳 Sample Bank Card (Demo)', network: 'Visa', mode: 'Debit', bank: 'Sample Bank', initialBalance: 12000, createdAt: new Date().toISOString() },
        { id: 'acc_demo_wallet', type: 'wallet', label: '📱 Sample Mobile Wallet (Demo)', kind: 'Digital', provider: 'Sample Wallet', initialBalance: 2500, createdAt: new Date().toISOString() }
      ];
      vault.accountTransfers = [];
      vault.stockData = [
        { id: 'stk_demo_1', name: 'Olive Oil Extra Virgin', category: 'Groceries', currentStock: 2, minStock: 3, unit: 'Bottle', unitPrice: 180, dailyDepletion: 0.1, expiryDate: '2027-01-01' }
      ];
      vault.pharmacyData = [
        { id: 'phm_demo_1', name: 'Panadol Extra 500mg', category: 'Analgesics', currentStock: 5, minStock: 10, unit: 'Strip', unitPrice: 45, dailyDepletion: 0.2, expiryDate: '2027-06-30' }
      ];
      vault.budgetLimits = { income: 3500, expense: 2000 };
      vault.updatedAt = new Date().toISOString();

      logAdminAction(admin.email, 'DEMO_DATA_ASSIGNED', 'user_management',
        `Main Admin assigned demonstration training & marketing dataset to vault ${targetVaultId}`);

      saveDatabase(db);
      res.json({
        ok: true,
        message: 'Demo training & marketing data assigned successfully by Main Admin.',
        vault
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 7. Clear Demo Data to Clean Slate (Exclusively for Main Admin)
  app.post('/api/admin/clear-demo-data', (req, res) => {
    try {
      const admin = requireMainAdmin(req, res);
      if (!admin) return;

      const targetVaultId = req.body?.targetVaultId || admin.vaultId || DEFAULT_VAULT_ID;
      if (db.vaults[targetVaultId]) {
        const vault = db.vaults[targetVaultId];
        vault.transactions = [];
        vault.accounts = [];
        vault.accountTransfers = [];
        vault.stockData = [];
        vault.pharmacyData = [];
        vault.budgetLimits = { income: 0, expense: 0 };
        vault.updatedAt = new Date().toISOString();
      }

      logAdminAction(admin.email, 'DEMO_DATA_CLEARED', 'user_management',
        `Main Admin cleared demonstration data to a clean slate in vault ${targetVaultId}`);

      saveDatabase(db);
      res.json({
        ok: true,
        message: 'Account reset to a 100% clean and clear slate.'
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 8. Public System Status for all clients (Web, Desktop, Mobile)
  app.get('/api/public/system-status', (req, res) => {
    if (db.systemConfig?.telemetry) {
      db.systemConfig.telemetry.totalApiRequests = (db.systemConfig.telemetry.totalApiRequests || 0) + 1;
    }
    res.json({
      ok: true,
      demoModeEnabled: isDemoModeEnabled(),
      emailConfigured: isEmailTransportConfigured(),
      maintenance: db.systemConfig?.maintenanceMode || { enabled: false, message: '', affectedPlatforms: [] },
      broadcast: db.systemConfig?.broadcastNotice || { enabled: false, message: '' },
      platforms: db.systemConfig?.platforms || {},
      featureFlags: db.systemConfig?.featureFlags || {}
    });
  });

  /* -------------------------------------------------------------------------
   * PRODUCTION PREREQUISITES VALIDATION & VITE / STATIC SERVING
   * ------------------------------------------------------------------------- */
  if (isProductionEnv) {
    const buildCheck = validateProductionBuild(DIST_DIR);
    if (!buildCheck.valid) {
      console.error(
        `[Forecaster Pro] PRODUCTION STARTUP ABORTED: Incomplete or missing production build in "${buildCheck.distDir}".\n` +
        buildCheck.errors.map(e => `  - ${e}`).join('\n') +
        `\nAction required: Run "npm run build" before starting the production server.`
      );
      throw new Error(`Production build validation failed: ${buildCheck.errors[0]}`);
    }
  }

  /* -------------------------------------------------------------------------
   * PROPERTY MANAGEMENT, RECEIPTS, AUDIT LOG & GEMINI ROUTES
   * ------------------------------------------------------------------------- */
  registerPropertySuiteRoutes(app, {
    db,
    saveDatabase,
    getAuthenticatedUser,
    logAdminAction,
    hashPassword,
    validateStrongPassword,
    dispatchOutboundEmail,
    isEmailTransportConfigured
  });

  /* -------------------------------------------------------------------------
   * LANDING & PROPERTY MANAGEMENT SPA ROUTES
   * ------------------------------------------------------------------------- */
  const setDevNoStoreHeaders = (res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  };

  app.get(['/landing', '/landing.html'], (req, res) => {
    if (isProductionEnv) {
      return res.sendFile(path.resolve(DIST_DIR, 'landing.html'));
    }
    setDevNoStoreHeaders(res);
    const candidateDist = path.resolve(DIST_DIR, 'landing.html');
    const candidateRoot = path.resolve(__dirname, 'landing.html');
    const file = fs.existsSync(candidateRoot) ? candidateRoot : candidateDist;
    res.sendFile(file);
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  /* -------------------------------------------------------------------------
   * VITE MIDDLEWARE / STATIC ASSETS
   * ------------------------------------------------------------------------- */
  if (isProductionEnv) {
    app.get(['/property-management', '/property-management.html', '/receipts'], (req, res) => {
      const allowedTabs = new Set(['register', 'overview', 'receipts', 'contracts', 'parties', 'terms', 'template', 'workspace', 'admin']);
      const rawTab = typeof req.query.tab === 'string' ? req.query.tab.trim().toLowerCase() : '';
      const targetTab = req.path === '/receipts' ? 'receipts' : (allowedTabs.has(rawTab) ? rawTab : 'overview');
      return res.redirect(302, `/?view=rentals&tab=${encodeURIComponent(targetTab)}`);
    });
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(DIST_DIR, 'index.html'));
    });
  } else {
    app.use((_req, res, next) => {
      setDevNoStoreHeaders(res);
      next();
    });

    // Serve public directory assets directly so scripts, service workers, and static files return proper JS/MIME types
    // Disable index fallback in dev so Vite transforms the root index.html consistently.
    app.use(express.static(path.resolve(__dirname, 'public'), {
      index: false,
      etag: false,
      lastModified: false,
      setHeaders: (res) => {
        setDevNoStoreHeaders(res);
      }
    }));

    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.get(['/property-management', '/property-management.html', '/receipts'], (req, res) => {
      const allowedTabs = new Set(['register', 'overview', 'receipts', 'contracts', 'parties', 'terms', 'template', 'workspace', 'admin']);
      const rawTab = typeof req.query.tab === 'string' ? req.query.tab.trim().toLowerCase() : '';
      const targetTab = req.path === '/receipts' ? 'receipts' : (allowedTabs.has(rawTab) ? rawTab : 'overview');
      return res.redirect(302, `/?view=rentals&tab=${encodeURIComponent(targetTab)}`);
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl.split('?')[0];
      // Do not serve index.html for API routes or file requests with extensions
      if (url.startsWith('/api') || (url.includes('.') && !url.endsWith('.html'))) {
        return res.status(404).send('Not found');
      }
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        if (fs.existsSync(indexPath)) {
          let html = fs.readFileSync(indexPath, 'utf-8');
          html = await vite.transformIndexHtml(req.originalUrl, html);
          setDevNoStoreHeaders(res);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
        } else {
          next();
        }
      } catch (e) {
        next(e);
      }
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`[Forecaster Pro] Server with Cloud Sync listening at http://${HOST}:${PORT}`);
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[Forecaster Pro] Port ${PORT} temporarily in use, retrying in 1s...`);
      setTimeout(() => {
        try { server.close(); } catch (_) {}
        server.listen(PORT, HOST);
      }, 1000);
    } else {
      console.error('[Forecaster Pro] Server error:', err);
    }
  });

  const shutdown = () => {
    try {
      server.close(() => process.exit(0));
    } catch (_) {
      process.exit(0);
    }
    setTimeout(() => process.exit(0), 1000);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
