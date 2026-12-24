import { toLocalDateKey } from '../utils/localDate';
import React, { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { propertyApi } from '../services/propertyApi';
import type {
  PropertyReceipt,
  ReceiptCustomField,
  ReceiptTemplateConfig,
  UserSession
} from '../types/propertyReceipt';
import { canWriteWorkspaceRecords, hasPrivilege } from '../utils/privileges';
import { normalizeReceiptTemplate } from '../utils/receiptNormalizer';
import { ReceiptErrorBoundary } from './ReceiptErrorBoundary';
import { ReceiptPreviewSheet } from './ReceiptPreviewSheet';

interface TemplateCustomizerProps {
  token: string;
  user?: UserSession;
  template: ReceiptTemplateConfig;
  sampleReceipt?: PropertyReceipt;
  onTemplateSaved: (nextTemplate: ReceiptTemplateConfig) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const FALLBACK_PREVIEW_RECEIPT: PropertyReceipt = {
  id: 'preview_sample',
  receiptNumber: 'PI-PREVIEW-001',
  propertyId: 'prop_sample',
  propertyNameEN: 'Nile View Residence — Apt 4B',
  propertyNameAR: 'برج إطلالة النيل — شقة 4B',
  unitCode: 'NV-4B',
  tenantName: 'Sample Tenant',
  tenantPhone: '+000-000-0001',
  tenantEmail: 'tenant@demo.invalid',
  paymentDate: toLocalDateKey(),
  billingPeriod: 'November 2026',
  category: 'Monthly Rent',
  paymentMethod: 'Instapay',
  baseRent: 20000,
  utilitiesAmount: 750,
  securityDepositAmount: 5000,
  vatRate: 14,
  vatAmount: 2905,
  totalAmount: 28655,
  currency: 'EGP',
  status: 'Paid',
  notesEN: 'Template live preview with dynamic modules and bilingual labels.',
  notesAR: 'معاينة حية لنموذج الإيصال باللغتين العربية والإنجليزية.',
  customFieldValues: {},
  dispatchHistory: [],
  createdAt: new Date().toISOString(),
  createdBy: 'Template Studio',
  updatedAt: new Date().toISOString()
};

export const TemplateCustomizer: React.FC<TemplateCustomizerProps> = ({
  token,
  user,
  template,
  sampleReceipt,
  onTemplateSaved,
  onNotify
}) => {
  const [draft, setDraft] = useState<ReceiptTemplateConfig>(() => normalizeReceiptTemplate(template));
  const [saving, setSaving] = useState(false);

  const [newLabelEN, setNewLabelEN] = useState('');
  const [newLabelAR, setNewLabelAR] = useState('');
  const [newType, setNewType] = useState<ReceiptCustomField['type']>('text');
  const [newRequired, setNewRequired] = useState(false);

  const updateLabel = (key: string, lang: 'en' | 'ar', val: string) => {
    setDraft(prev => {
      const prevLabels = prev.labels && typeof prev.labels === 'object' ? prev.labels : {};
      return {
        ...prev,
        labels: {
          ...prevLabels,
          [key]: {
            en: lang === 'en' ? val : prevLabels[key]?.en || '',
            ar: lang === 'ar' ? val : prevLabels[key]?.ar || ''
          }
        }
      };
    });
  };

  const handleAddCustomField = () => {
    if (!newLabelEN.trim()) return;
    const cleanKey = newLabelEN
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || `field_${Date.now()}`;
    const field: ReceiptCustomField = {
      id: `cf_${Date.now()}`,
      key: cleanKey,
      labelEN: newLabelEN.trim(),
      labelAR: newLabelAR.trim() || newLabelEN.trim(),
      type: newType,
      required: newRequired,
      enabled: true
    };
    setDraft(prev => ({
      ...prev,
      customFields: [...(Array.isArray(prev.customFields) ? prev.customFields : []), field]
    }));
    setNewLabelEN('');
    setNewLabelAR('');
    setNewRequired(false);
  };

  const handleRemoveCustomField = (id: string) => {
    setDraft(prev => ({
      ...prev,
      customFields: (Array.isArray(prev.customFields) ? prev.customFields : []).filter(f => f.id !== id)
    }));
  };

  const handleToggleCustomField = (id: string) => {
    setDraft(prev => ({
      ...prev,
      customFields: (Array.isArray(prev.customFields) ? prev.customFields : []).map(f =>
        f.id === id ? { ...f, enabled: !f.enabled } : f
      )
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (user && (!canWriteWorkspaceRecords(user) || !hasPrivilege(user, 'template:customize'))) {
      onNotify('error', 'Read-only viewer role cannot modify receipt templates directly.');
      return;
    }
    setSaving(true);
    try {
      const res = await propertyApi.updateTemplate(token, draft);
      onTemplateSaved(res.template);
      onNotify('success', 'Saved bilingual receipt template and logged TEMPLATE_UPDATED.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to update receipt template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSave}
        className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6 text-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Receipt Template Customizer
            </h3>
            <p className="text-slate-500 mt-0.5">
              Customize landlord titles, English &amp; Arabic labels, modules, and custom fields.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Template'}</span>
          </button>
        </div>

        {/* Landlord Header & Footer */}
        <div className="space-y-3">
          <p className="font-bold uppercase tracking-wider text-[11px] text-slate-500">Landlord Branding</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Landlord Name (EN)</label>
              <input
                type="text"
                value={draft.landlordNameEN}
                onChange={e => setDraft({ ...draft, landlordNameEN: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Landlord Name (AR)</label>
              <input
                dir="rtl"
                type="text"
                value={draft.landlordNameAR}
                onChange={e => setDraft({ ...draft, landlordNameAR: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Receipt Title (EN)</label>
              <input
                type="text"
                value={draft.headerTitleEN}
                onChange={e => setDraft({ ...draft, headerTitleEN: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Receipt Title (AR)</label>
              <input
                dir="rtl"
                type="text"
                value={draft.headerTitleAR}
                onChange={e => setDraft({ ...draft, headerTitleAR: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Tax Registration Label</label>
            <input
              type="text"
              value={draft.taxIdLabel}
              onChange={e => setDraft({ ...draft, taxIdLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>
        </div>

        {/* Module Toggles */}
        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
          <p className="font-bold uppercase tracking-wider text-[11px] text-slate-500">Financial Line-Item Modules</p>
          <div className="space-y-2.5">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">VAT Module</p>
                <p className="text-[11px] text-slate-500">Display statutory VAT line and calculate tax rate</p>
              </div>
              <input
                type="checkbox"
                checked={draft.showVatModule}
                onChange={e => setDraft({ ...draft, showVatModule: e.target.checked })}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            {draft.showVatModule && (
              <div className="pl-3 flex items-center justify-between gap-3">
                <label className="font-semibold text-slate-600 dark:text-slate-400">Default VAT Percentage (%)</label>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="0.5"
                  value={draft.defaultVatPercent}
                  onChange={e => setDraft({ ...draft, defaultVatPercent: Number(e.target.value) || 0 })}
                  className="w-24 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-right tabular-nums"
                />
              </div>
            )}

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Security Deposit Module</p>
                <p className="text-[11px] text-slate-500">Include refundable lease deposit line on receipts</p>
              </div>
              <input
                type="checkbox"
                checked={draft.showSecurityDepositModule}
                onChange={e => setDraft({ ...draft, showSecurityDepositModule: e.target.checked })}
                className="w-4 h-4 accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">Utilities &amp; Services Module</p>
                <p className="text-[11px] text-slate-500">Include water, electricity, gas &amp; building maintenance fees</p>
              </div>
              <input
                type="checkbox"
                checked={draft.showUtilitiesModule}
                onChange={e => setDraft({ ...draft, showUtilitiesModule: e.target.checked })}
                className="w-4 h-4 accent-blue-600"
              />
            </label>
          </div>
        </div>

        {/* Bilingual Labels Dictionary */}
        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
          <p className="font-bold uppercase tracking-wider text-[11px] text-slate-500">
            English &amp; Arabic Field Labels
          </p>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {Object.entries(draft.labels || {}).map(([key, pair]) => (
              <div key={key} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={pair?.en || ''}
                  onChange={e => updateLabel(key, 'en', e.target.value)}
                  placeholder={`${key} (EN)`}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <input
                  dir="rtl"
                  type="text"
                  value={pair?.ar || ''}
                  onChange={e => updateLabel(key, 'ar', e.target.value)}
                  placeholder={`${key} (AR)`}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Custom Fields Builder */}
        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
          <p className="font-bold uppercase tracking-wider text-[11px] text-slate-500">
            Custom Receipt Fields
          </p>
          <div className="space-y-2">
            {(draft.customFields || []).map(field => (
              <div
                key={field.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800"
              >
                <label className="flex items-center gap-2.5 cursor-pointer flex-1">
                  <input
                    type="checkbox"
                    checked={field.enabled}
                    onChange={() => handleToggleCustomField(field.id)}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{field.labelEN}</span>
                    <span className="mx-1.5 text-slate-400">/</span>
                    <span className="font-arabic text-slate-600 dark:text-slate-300">{field.labelAR}</span>
                    <span className="ml-2 font-mono text-[10px] text-slate-400">({field.type})</span>
                  </div>
                </label>
                <button
                  type="button"
                  onClick={() => handleRemoveCustomField(field.id)}
                  className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2">
            <input
              type="text"
              value={newLabelEN}
              onChange={e => setNewLabelEN(e.target.value)}
              placeholder="New Label (EN)"
              className="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <input
              dir="rtl"
              type="text"
              value={newLabelAR}
              onChange={e => setNewLabelAR(e.target.value)}
              placeholder="التسمية بالعربية"
              className="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
            />
            <select
              value={newType}
              onChange={e => setNewType(e.target.value as ReceiptCustomField['type'])}
              className="sm:col-span-2 px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="text">Text</option>
              <option value="number">Num</option>
              <option value="date">Date</option>
            </select>
            <button
              type="button"
              onClick={handleAddCustomField}
              className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </div>
        </div>
      </form>

      {/* Live Preview */}
      <div className="xl:col-span-6 space-y-3">
        <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-900 dark:text-white">Live Template Preview</span>
          <span className="font-mono text-[11px] text-slate-500">Updates in real time</span>
        </div>
        <ReceiptErrorBoundary title="Unable to render Bilingual Receipt preview">
          <ReceiptPreviewSheet receipt={sampleReceipt || FALLBACK_PREVIEW_RECEIPT} template={draft} />
        </ReceiptErrorBoundary>
      </div>
    </div>
  );
};
