import React from 'react';
import type { PropertyReceipt, ReceiptTemplateConfig } from '../types/propertyReceipt';
import { MaskedValue } from './MaskedValue';

interface ReceiptPreviewSheetProps {
  receipt: PropertyReceipt;
  template: ReceiptTemplateConfig;
}

function formatMoney(amount: number, currency: string): string {
  return `${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} ${currency}`;
}

export const ReceiptPreviewSheet: React.FC<ReceiptPreviewSheetProps> = ({ receipt, template }) => {
  const getLabel = (key: string, fallbackEN: string, fallbackAR: string) => ({
    en: template.labels?.[key]?.en || fallbackEN,
    ar: template.labels?.[key]?.ar || fallbackAR
  });

  const enabledCustomFields = (template.customFields || []).filter(cf => cf.enabled);

  const lReceiptNo = getLabel('receiptNo', 'Receipt No.', 'رقم الإيصال');
  const lDate = getLabel('date', 'Payment Date', 'تاريخ السداد');
  const lTenant = getLabel('tenant', 'Received From (Tenant)', 'استلمنا من السيد / المستأجر');
  const lProperty = getLabel('property', 'Property & Unit', 'العقار والوحدة');
  const lPeriod = getLabel('period', 'Billing Period', 'عن فترة');
  const lMethod = getLabel('paymentMethod', 'Payment Method', 'طريقة الدفع');
  const lBaseRent = getLabel('baseRent', 'Base Rental Amount', 'قيمة الإيجار الأساسي');
  const lUtilities = getLabel('utilities', 'Utilities & Services', 'المرافق والخدمات');
  const lDeposit = getLabel('securityDeposit', 'Security Deposit', 'مبلغ التأمين');
  const lVat = getLabel('vat', 'Value Added Tax (VAT)', 'ضريبة القيمة المضافة');
  const lTotal = getLabel('total', 'Total Amount Received', 'إجمالي المبلغ المستلم');
  const lSignature = getLabel('signature', 'Authorized Landlord Signature', 'توقيع المالك / المفوض');

  return (
    <div
      id="printable-receipt-sheet"
      className="bg-white text-slate-900 border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6"
    >
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1">
          <p className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
            {template.portfolioTitleEN}
          </p>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            {template.landlordNameEN}
          </h2>
          <p className="text-xs font-medium text-slate-600">{template.headerTitleEN}</p>
          {template.taxIdLabel && (
            <p className="text-[11px] font-mono text-slate-500 pt-1">
              Tax Ref: <MaskedValue value={template.taxIdLabel} maskText="••••••••••" />
            </p>
          )}
        </div>

        <div dir="rtl" className="font-arabic space-y-1 text-right">
          <p className="text-[11px] font-medium text-slate-500">{template.portfolioTitleAR}</p>
          <h2 className="text-xl font-bold text-slate-900">{template.landlordNameAR}</h2>
          <p className="text-xs font-medium text-slate-700">{template.headerTitleAR}</p>
          <div className="pt-1 flex items-center justify-end gap-2">
            <span className="inline-block px-2 py-0.5 border border-slate-300 rounded text-[11px] font-mono font-semibold text-slate-800">
              {receipt.status.toUpperCase()}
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
          <p className="text-sm font-mono font-bold text-slate-900 tabular-nums">{receipt.receiptNumber}</p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lDate.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lDate.ar}</span>
          </div>
          <p className="text-sm font-mono font-semibold text-slate-900 tabular-nums">{receipt.paymentDate}</p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lTenant.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lTenant.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{receipt.tenantName}</p>
          {(receipt.tenantPhone || receipt.tenantEmail) && (
            <p className="text-[11px] text-slate-500 font-mono">
              <MaskedValue value={[receipt.tenantPhone, receipt.tenantEmail].filter(Boolean).join(' • ')} maskText="•••••••• • ••••••••" />
            </p>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lProperty.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lProperty.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">
            {receipt.propertyNameEN} ({receipt.unitCode})
          </p>
          <p dir="rtl" className="font-arabic text-xs text-slate-600">
            {receipt.propertyNameAR}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lPeriod.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lPeriod.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">{receipt.billingPeriod}</p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500 font-medium">{lMethod.en}</span>
            <span dir="rtl" className="font-arabic text-slate-500">{lMethod.ar}</span>
          </div>
          <p className="text-sm font-semibold text-slate-900">
            {receipt.paymentMethod} — {receipt.category}
          </p>
        </div>
      </div>

      {/* Dynamic Custom Fields */}
      {enabledCustomFields.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-slate-200 pt-4">
          {enabledCustomFields.map(field => (
            <div key={field.id} className="flex items-center justify-between gap-3 py-1.5 px-3 rounded-lg border border-slate-200">
              <div>
                <p className="text-[11px] font-medium text-slate-500">{field.labelEN}</p>
                <p className="text-xs font-mono font-semibold text-slate-900 mt-0.5">
                  {receipt.customFieldValues?.[field.key] || '—'}
                </p>
              </div>
              <span dir="rtl" className="font-arabic text-[11px] text-slate-500 text-right">
                {field.labelAR}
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
            <tr>
              <td className="py-2.5 px-4 font-medium text-slate-800">{lBaseRent.en}</td>
              <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lBaseRent.ar}</td>
              <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                <MaskedValue value={formatMoney(receipt.baseRent, receipt.currency)} maskText={`•••••• ${receipt.currency}`} />
              </td>
            </tr>

            {template.showUtilitiesModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">{lUtilities.en}</td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lUtilities.ar}</td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue value={formatMoney(receipt.utilitiesAmount, receipt.currency)} maskText={`•••••• ${receipt.currency}`} />
                </td>
              </tr>
            )}

            {template.showSecurityDepositModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">{lDeposit.en}</td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">{lDeposit.ar}</td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue value={formatMoney(receipt.securityDepositAmount, receipt.currency)} maskText={`•••••• ${receipt.currency}`} />
                </td>
              </tr>
            )}

            {template.showVatModule && (
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-800">
                  {lVat.en} ({receipt.vatRate}%)
                </td>
                <td dir="rtl" className="py-2.5 px-4 text-right font-arabic text-slate-700">
                  {lVat.ar} ({receipt.vatRate}%)
                </td>
                <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  <MaskedValue value={formatMoney(receipt.vatAmount, receipt.currency)} maskText={`•••••• ${receipt.currency}`} />
                </td>
              </tr>
            )}
          </tbody>
          <tfoot className="bg-slate-900 text-white">
            <tr>
              <td className="py-3 px-4 font-bold">{lTotal.en}</td>
              <td dir="rtl" className="py-3 px-4 text-right font-arabic font-bold">{lTotal.ar}</td>
              <td className="py-3 px-4 text-right font-mono text-sm font-bold tabular-nums">
                <MaskedValue value={formatMoney(receipt.totalAmount, receipt.currency)} maskText={`•••••• ${receipt.currency}`} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Bilingual Notes */}
      {(receipt.notesEN || receipt.notesAR) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">Remarks</p>
            <p className="text-slate-700 leading-relaxed">{receipt.notesEN || '—'}</p>
          </div>
          <div dir="rtl" className="font-arabic text-right">
            <p className="text-[11px] font-semibold text-slate-500 mb-1">ملاحظات</p>
            <p className="text-slate-700 leading-relaxed">{receipt.notesAR || '—'}</p>
          </div>
        </div>
      )}

      {/* Footer & Authorized Signature */}
      <div className="border-t border-slate-200 pt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-6 text-xs">
        <div className="space-y-1.5 max-w-md">
          <p className="text-slate-600 leading-relaxed">{template.footerNoteEN}</p>
          <p dir="rtl" className="font-arabic text-slate-600 leading-relaxed text-right sm:text-left">
            {template.footerNoteAR}
          </p>
        </div>

        <div className="text-center sm:text-right shrink-0 min-w-[190px]">
          <div className="border-b border-slate-400 h-8 mb-1.5" />
          <p className="font-semibold text-slate-800">{lSignature.en}</p>
          <p dir="rtl" className="font-arabic text-[11px] text-slate-500">{lSignature.ar}</p>
          <p className="text-[10px] font-mono text-slate-400 mt-1">
            Issued by {receipt.createdBy}
          </p>
        </div>
      </div>

      <p className="pt-3 border-t border-slate-100 text-[10px] text-slate-500 italic text-center">
        Administrative record only — does not replace stamped legal leases or official ETA electronic receipts.
      </p>
    </div>
  );
};
