import React from 'react';
import type { PropertyReceipt, ReceiptTemplateConfig } from '../types/propertyReceipt';
import {
  formatReceiptCoverageDetails,
  normalizePropertyReceipt,
  normalizeReceiptTemplate,
  safeFormatMoney,
  safeTrim
} from '../utils/receiptNormalizer';
import { MaskedValue } from './MaskedValue';

interface ReceiptPreviewSheetProps {
  receipt?: PropertyReceipt | null;
  template?: ReceiptTemplateConfig | null;
  lang?: 'both' | 'en' | 'ar';
}

export const ReceiptPreviewSheet: React.FC<ReceiptPreviewSheetProps> = ({ receipt, template, lang = 'both' }) => {
  if (!receipt || typeof receipt !== 'object') {
    return (
      <div
        id="printable-receipt-sheet"
        className="bg-white text-slate-900 border border-slate-200 rounded-2xl p-8 text-center space-y-1.5"
      >
        <p className="text-sm font-semibold text-slate-800">No receipt selected for preview</p>
        <p dir="rtl" className="font-arabic text-xs text-slate-500">
          لا يوجد إيصال محدد للمعاينة حالياً
        </p>
      </div>
    );
  }

  const safeReceipt = normalizePropertyReceipt(receipt);
  const safeTemplate = normalizeReceiptTemplate(template);

  const getLabel = (key: string, fallbackEN: string, fallbackAR: string) => ({
    en: safeTrim(safeTemplate.labels?.[key]?.en) || fallbackEN,
    ar: safeTrim(safeTemplate.labels?.[key]?.ar) || fallbackAR
  });

  const enabledCustomFields = (Array.isArray(safeTemplate.customFields) ? safeTemplate.customFields : []).filter(
    cf => Boolean(cf && cf.enabled)
  );

  const lReceiptNo = getLabel('receiptNo', 'Receipt No.', 'رقم الإيصال');
  const lDate = getLabel('date', 'Payment / Receipt Date', 'تاريخ السداد / الإصدار');
  const lTenant = getLabel('tenant', 'Received From (Tenant)', 'استلمنا من السيد / المستأجر');
  const lProperty = getLabel('property', 'Property & Unit', 'العقار والوحدة');
  const lPeriod = getLabel('period', 'Coverage Period / Month', 'الفترة المغطاة / الشهر');
  const lTerm = getLabel('rentalTerm', 'Rental Term / Billing Mode', 'المدة الإيجارية / نمط السداد');
  const lCoverage = getLabel('coverage', 'Coverage', 'الفترة المغطاة');
  const lMethod = getLabel('paymentMethod', 'Payment Method', 'طريقة الدفع');
  const lBaseRent = getLabel('baseRent', 'Base Rental Amount', 'قيمة الإيجار الأساسي');
  const lUtilities = getLabel('utilities', 'Utilities & Services', 'المرافق والخدمات');
  const lDeposit = getLabel('securityDeposit', 'Security Deposit', 'مبلغ التأمين');
  const lVat = getLabel('vat', 'Value Added Tax (VAT)', 'ضريبة القيمة المضافة');
  const lTotal = getLabel('total', 'Total Amount Received', 'إجمالي المبلغ المستلم');
  const lSignature = getLabel('signature', 'Authorized Landlord Signature', 'توقيع المالك / المفوض');

  const isArOnly = lang === 'ar';
  const isEnOnly = lang === 'en';
  const covEN = formatReceiptCoverageDetails(safeReceipt, 'en');
  const covAR = formatReceiptCoverageDetails(safeReceipt, 'ar');

  const contactSummary = [safeTrim(safeReceipt.tenantPhone), safeTrim(safeReceipt.tenantEmail)]
    .filter(Boolean)
    .join(' • ');
  const statusBadgeText = (safeTrim(safeReceipt.status, 'Paid') || 'PAID').toUpperCase();
  const unitCodeDisplay = safeTrim(safeReceipt.unitCode);
  const propertyHeadingEN = unitCodeDisplay
    ? `${safeTrim(safeReceipt.propertyNameEN, 'Property Unit') || 'Property Unit'} (${unitCodeDisplay})`
    : safeTrim(safeReceipt.propertyNameEN, 'Property Unit') || 'Property Unit';

  return (
    <div
      id="printable-receipt-sheet"
      dir={isArOnly ? 'rtl' : 'ltr'}
      lang={isArOnly ? 'ar' : 'en'}
      className={`bg-white text-slate-900 border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 ${isArOnly ? 'font-arabic' : ''}`}
    >
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
            {safeTemplate.portfolioTitleEN || 'Property Portfolio'}
          </p>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            {safeTemplate.landlordNameEN || 'Property Owner'}
          </h2>
          <p className="text-xs font-medium text-slate-600">
            {safeTemplate.headerTitleEN || 'Official Rental & Financial Receipt'}
          </p>
          {safeTrim(safeTemplate.taxIdLabel) && (
            <p className="text-[11px] font-mono text-slate-500 pt-1">
              Tax Ref: <MaskedValue value={safeTrim(safeTemplate.taxIdLabel)} maskText="••••••••••" />
            </p>
          )}
        </div>

        <div dir="rtl" className="font-arabic space-y-1 text-right">
          <p className="text-[11px] font-medium text-slate-500">
            {safeTemplate.portfolioTitleAR || 'محفظة إدارة العقارات'}
          </p>
          <h2 className="text-xl font-bold text-slate-900">
            {safeTemplate.landlordNameAR || 'المالك / المؤجر'}
          </h2>
          <p className="text-xs font-medium text-slate-700">
            {safeTemplate.headerTitleAR || 'إيصال استلام إيجار ومستحقات مالية'}
          </p>
          <div className="pt-1 flex items-center justify-end gap-2">
            <span className="inline-block px-2 py-0.5 border border-slate-300 rounded text-[11px] font-mono font-semibold text-slate-800">
              {statusBadgeText}
            </span>
          </div>
        </div>
      </div>

      {/* Metadata Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lReceiptNo.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lReceiptNo.ar}</span>
          </div>
          <p className="text-sm font-mono font-bold text-slate-900 tabular-nums">
            {safeReceipt.receiptNumber || '—'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lDate.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lDate.ar}</span>
          </div>
          <p className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
            {safeReceipt.paymentDate || '—'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lTenant.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lTenant.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{safeReceipt.tenantName || '—'}</p>
          {contactSummary && (
            <p className="text-[11px] text-slate-500 font-mono">
              <MaskedValue value={contactSummary} maskText="•••••••• • ••••••••" />
            </p>
          )}
          {Array.isArray(safeReceipt.coTenants) && safeReceipt.coTenants.length > 0 && (
            <div className="pt-1.5 border-t border-slate-200/80 space-y-1">
              {safeReceipt.coTenants.map((ct, idx) => (
                <p key={`${ct.id || ct.fullName}_${idx}`} className="text-[11px] text-slate-700 font-mono">
                  <span className="font-semibold text-slate-900">{ct.fullName}</span>
                  {ct.nationalId ? (
                    <>
                      {' · ID '}
                      <MaskedValue value={ct.nationalId} maskText="••••••••••••••" />
                    </>
                  ) : null}
                  {ct.phone ? (
                    <>
                      {' · '}
                      <MaskedValue value={ct.phone} maskText="••••••••••" />
                    </>
                  ) : null}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lProperty.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lProperty.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{propertyHeadingEN}</p>
          <p dir="rtl" className="font-arabic text-xs text-slate-600">
            {safeReceipt.propertyNameAR || '—'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            {!isArOnly && <span className="text-slate-500 font-medium">{lPeriod.en}</span>}
            {!isEnOnly && <span dir="rtl" className="font-arabic text-slate-500">{lPeriod.ar}</span>}
          </div>
          {!isArOnly && <p className="text-sm font-semibold text-slate-900">{covEN.periodLabel}</p>}
          {!isEnOnly && <p dir="rtl" className="font-arabic text-xs font-semibold text-slate-700">{covAR.periodLabel}</p>}
          <p className="text-[11px] text-slate-600 pt-0.5 border-t border-slate-200/80">
            {!isArOnly && <span>{lTerm.en}: <strong className="text-slate-800">{covEN.termModeLabel}</strong></span>}
            {lang === 'both' && <span className="mx-1.5 text-slate-300">|</span>}
            {!isEnOnly && <span dir="rtl" className="font-arabic">{lTerm.ar}: <strong className="text-slate-800">{covAR.termModeLabel}</strong></span>}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lMethod.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lMethod.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">
            {safeReceipt.paymentMethod || '—'} — {safeReceipt.category || 'Monthly Rent'}
          </p>
          {(safeReceipt.accountName || safeReceipt.accountId) && (
            <p className="text-[11px] text-slate-600 pt-0.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-1">
              {!isArOnly && (
                <span>
                  Account: <strong className="text-slate-800">{safeReceipt.accountName || safeReceipt.accountId}</strong>
                </span>
              )}
              {!isEnOnly && (
                <span dir="rtl" className="font-arabic">
                  الحساب: <strong className="text-slate-800">{safeReceipt.accountNameAR || safeReceipt.accountName || safeReceipt.accountId}</strong>
                </span>
              )}
            </p>
          )}
          <p className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1">
            {!isArOnly && (
              <span>
                Tenant Scope:{' '}
                <strong className="text-slate-700">
                  {safeReceipt.tenantScope === 'same_workspace'
                    ? 'Same Workspace (Internal)'
                    : safeReceipt.tenantScope === 'another_workspace'
                    ? `Another Workspace${safeReceipt.sourceWorkspaceName || safeReceipt.sourceWorkspaceId ? ` (${safeReceipt.sourceWorkspaceName || safeReceipt.sourceWorkspaceId})` : ''}`
                    : `External Tenant${safeReceipt.externalTenantRef ? ` (${safeReceipt.externalTenantRef})` : ''}`}
                </strong>
              </span>
            )}
            {!isEnOnly && (
              <span dir="rtl" className="font-arabic">
                النطاق:{' '}
                <strong className="text-slate-700">
                  {safeReceipt.tenantScope === 'same_workspace'
                    ? 'نفس مساحة العمل (تحويل داخلي)'
                    : safeReceipt.tenantScope === 'another_workspace'
                    ? `مساحة عمل أخرى${safeReceipt.sourceWorkspaceName || safeReceipt.sourceWorkspaceId ? ` (${safeReceipt.sourceWorkspaceName || safeReceipt.sourceWorkspaceId})` : ''}`
                    : `مستأجر خارجي${safeReceipt.externalTenantRef ? ` (${safeReceipt.externalTenantRef})` : ''}`}
                </strong>
              </span>
            )}
          </p>
        </div>
      </div>

      {/* Dynamic Custom Fields */}
      {enabledCustomFields.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-slate-200 pt-4">
          {enabledCustomFields.map(field => (
            <div key={field.id} className="flex items-center justify-between gap-3 py-1.5 px-3 rounded-lg border border-slate-200">
              <div>
                <p className="text-[11px] font-medium text-slate-500">{field.labelEN || field.key}</p>
                <p className="text-xs font-mono font-semibold text-slate-900 mt-0.5">
                  {safeTrim(safeReceipt.customFieldValues?.[field.key]) || '—'}
                </p>
              </div>
              <span dir="rtl" className="font-arabic text-[11px] text-slate-500 text-right">
                {field.labelAR || field.labelEN || '—'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Line-Item Financial Breakdown */}
      <div className="border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
            <tr>
              <th className="text-left py-2.5 px-4 font-semibold">Line Item</th>
              <th dir="rtl" className="text-right py-2.5 px-4 font-arabic font-semibold">البند</th>
              <th className="text-right py-2.5 px-4 font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            <tr id="receipt-row-coverage" className="bg-slate-50/80">
              <td colSpan={3} className="py-2.5 px-4 space-y-1">
                {!isArOnly && (
                  <p className="text-[11px] font-semibold text-slate-800">{covEN.coverageLine}</p>
                )}
                {!isEnOnly && (
                  <p dir="rtl" className={`font-arabic text-[11px] font-semibold ${isArOnly ? 'text-slate-800 text-right' : 'text-slate-600 text-right'}`}>
                    {covAR.coverageLine}
                  </p>
                )}
                <span className="sr-only">{lCoverage.en} / {lCoverage.ar}</span>
              </td>
            </tr>
            <tr>
              <td className="py-2.5 px-4 font-medium text-slate-800">{lBaseRent.en}</td>
              <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lBaseRent.ar}</td>
              <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                <MaskedValue
                  value={safeFormatMoney(safeReceipt.baseRent, safeReceipt.currency)}
                  maskText={`•••••• ${safeReceipt.currency}`}
                />
              </td>
            </tr>

            {safeTemplate.showUtilitiesModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">{lUtilities.en}</td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lUtilities.ar}</td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue
                    value={safeFormatMoney(safeReceipt.utilitiesAmount, safeReceipt.currency)}
                    maskText={`•••••• ${safeReceipt.currency}`}
                  />
                </td>
              </tr>
            )}

            {safeTemplate.showSecurityDepositModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">{lDeposit.en}</td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lDeposit.ar}</td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue
                    value={safeFormatMoney(safeReceipt.securityDepositAmount, safeReceipt.currency)}
                    maskText={`•••••• ${safeReceipt.currency}`}
                  />
                </td>
              </tr>
            )}

            {safeTemplate.showVatModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">
                  {lVat.en} ({safeReceipt.vatRate}%)
                </td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">
                  {lVat.ar} ({safeReceipt.vatRate}%)
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue
                    value={safeFormatMoney(safeReceipt.vatAmount, safeReceipt.currency)}
                    maskText={`•••••• ${safeReceipt.currency}`}
                  />
                </td>
              </tr>
            )}
          </tbody>
          <tfoot className="bg-slate-900 text-white">
            <tr>
              <td className="py-3 px-4 font-bold">{lTotal.en}</td>
              <td dir="rtl" className="py-3 px-4 text-right font-arabic font-bold">{lTotal.ar}</td>
              <td className="py-3 px-4 text-right font-mono text-sm font-bold tabular-nums">
                <MaskedValue
                  value={safeFormatMoney(safeReceipt.totalAmount, safeReceipt.currency)}
                  maskText={`•••••• ${safeReceipt.currency}`}
                />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Bilingual Notes */}
      {(safeTrim(safeReceipt.notesEN) || safeTrim(safeReceipt.notesAR)) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Remarks</p>
            <p className="text-slate-700 leading-relaxed">{safeTrim(safeReceipt.notesEN) || '—'}</p>
          </div>
          <div dir="rtl" className="font-arabic text-right">
            <p className="text-[11px] font-semibold text-slate-500 mb-1">ملاحظات</p>
            <p className="text-slate-700 leading-relaxed">{safeTrim(safeReceipt.notesAR) || '—'}</p>
          </div>
        </div>
      )}

      {/* Footer & Authorized Signature */}
      <div className="border-t border-slate-200 pt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-6 text-xs">
        <div className="space-y-1.5 max-w-md">
          <p className="text-slate-600 leading-relaxed">{safeTemplate.footerNoteEN || ''}</p>
          <p dir="rtl" className="font-arabic text-slate-600 leading-relaxed text-right sm:text-left">
            {safeTemplate.footerNoteAR || ''}
          </p>
        </div>

        <div className="text-center sm:text-right shrink-0 min-w-[190px]">
          <div className="border-b border-slate-400 h-8 mb-1.5" />
          <p className="font-semibold text-slate-800">{lSignature.en}</p>
          <p dir="rtl" className="font-arabic text-[11px] text-slate-500">{lSignature.ar}</p>
          <p className="text-[10px] font-mono text-slate-400 mt-1">
            Issued by {safeReceipt.createdBy || 'Workspace User'}
          </p>
        </div>
      </div>

      <p className="pt-3 border-t border-slate-100 text-[10px] text-slate-500 italic text-center">
        Administrative record only — does not replace stamped legal leases or official ETA electronic receipts.
      </p>
    </div>
  );
};
