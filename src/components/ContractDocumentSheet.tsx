import React from 'react';
import type { LeaseContractRecord } from '../types/propertyReceipt';
import { interpolateContractBody } from '../utils/contractTemplate';
import { MaskedValue } from './MaskedValue';

interface ContractDocumentSheetProps {
  contract: LeaseContractRecord;
  compactPreview?: boolean;
}

export const ContractDocumentSheet: React.FC<ContractDocumentSheetProps> = ({
  contract,
  compactPreview = false
}) => {
  const enabledClauses = [...(contract.clauses || [])]
    .filter(c => c.enabled !== false)
    .sort((a, b) => a.order - b.order);

  const landlord = contract.landlordSnapshot;
  const tenant = contract.tenantSnapshot;

  return (
    <div
      id="printable-contract-sheet"
      dir="rtl"
      className={`font-arabic bg-white text-slate-950 border-2 border-slate-900 p-1.5 mx-auto ${
        compactPreview ? 'max-w-[780px]' : 'max-w-[820px]'
      }`}
    >
      <div className="border border-slate-900 p-5 sm:p-8 space-y-5 leading-relaxed text-[14px]">
        {/* Official Contract Title Header */}
        <header className="text-center space-y-1.5 pb-2">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950">
            {contract.headerTitleAR || 'عقد إيجار'}
          </h1>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-950">
            {contract.headerSubtitleAR || 'شقة سكنية مفروشة'}
          </h2>
          {contract.legalNoticeAR && (
            <p className="text-sm font-bold text-slate-900 pt-0.5">{contract.legalNoticeAR}</p>
          )}
          {contract.lawReferenceAR && (
            <p className="text-sm font-bold text-slate-900 underline underline-offset-4">
              {contract.lawReferenceAR}
            </p>
          )}
        </header>

        {/* Notary / Execution Date Metadata */}
        <section className="space-y-1.5 text-[13.5px] font-medium">
          <p>
            إنه في يوم: <span className="font-bold">{contract.contractDay || '..........'}</span>{' '}
            الموافق: <span className="font-bold tabular-nums">{contract.contractDate || '..../..../......'}</span>
          </p>
          <div className="flex flex-wrap justify-between gap-4">
            <p>
              مكتب توثيق:{' '}
              <span className="font-bold">{contract.notaryOffice || '........................'}</span>
            </p>
            <p>
              في تمام الساعة:{' '}
              <span className="font-bold tabular-nums">{contract.contractTime || '............'}</span>
            </p>
          </div>
          <div className="flex flex-wrap justify-between gap-4">
            <p>أمامنا نحن / ........................................</p>
            <p className="font-semibold">{contract.notaryOfficial || 'موثق العقود بالمكتب المذكور.'}</p>
          </div>
          <p className="pt-1 font-semibold">حرر هذا العقد بين كل من :</p>
        </section>

        {/* Party 1: Landlord */}
        <section className="space-y-1 text-[14px]">
          <p>
            <span className="font-extrabold">أولاً: السيد / </span>
            <span className="font-bold">{landlord.nameAR || '................................'}</span>
            {' — '}
            <span>{landlord.nationalityAR || 'مصري الجنسية'}</span>
            {landlord.religionAR ? ` — ${landlord.religionAR}` : ''}
          </p>
          <p>
            ومقيم في: <span className="font-semibold">{landlord.addressAR || '................................'}</span>
          </p>
          <div className="flex items-center justify-between gap-4">
            <p>
              ويحمل رقم قومي /{' '}
              <span className="font-bold tabular-nums tracking-wide">
                <MaskedValue value={landlord.nationalId || '........................'} maskText="••••••••••••••" />
              </span>
            </p>
            <span className="font-extrabold text-[14px] shrink-0">(طرف أول مؤجر)</span>
          </div>
        </section>

        {/* Party 2: Tenant */}
        <section className="space-y-1 text-[14px]">
          <p>
            <span className="font-extrabold">ثانياً: السيد / </span>
            <span className="font-bold">{tenant.nameAR || '................................'}</span>
            {' — '}
            <span>{tenant.nationalityAR || 'مصري الجنسية'}</span>
            {tenant.religionAR ? ` — ${tenant.religionAR}` : ''}
          </p>
          <p>
            ومقيم في: <span className="font-semibold">{tenant.addressAR || '................................'}</span>
          </p>
          <div className="flex items-center justify-between gap-4">
            <p>
              ويحمل رقم قومي /{' '}
              <span className="font-bold tabular-nums tracking-wide">
                <MaskedValue value={tenant.nationalId || '........................'} maskText="••••••••••••••" />
              </span>
              {tenant.idIssuePlace ? ` — ${tenant.idIssuePlace}` : ''}
            </p>
            <span className="font-extrabold text-[14px] shrink-0">(طرف ثان مستأجر)</span>
          </div>
        </section>

        {/* Preamble */}
        <p className="font-semibold text-[14px] pt-1">
          {contract.preambleAR ||
            'وبعد أن أقر الطرفان بأهليتهما للتصرف والتعاقد اتفقا فيما بينهما على ما يلي:'}
        </p>

        {/* Contract Clauses */}
        <div className="space-y-5 pt-1">
          {enabledClauses.map(clause => {
            const renderedBody = interpolateContractBody(clause.bodyAR, contract);
            const isInventoryClause =
              clause.id === 'clause_12' || clause.bodyAR.includes('{{inventoryList}}');
            return (
              <article
                key={clause.id}
                className="contract-clause-block space-y-2 break-inside-avoid"
              >
                <h3 className="text-center font-extrabold text-[16px] underline underline-offset-4 text-slate-950">
                  {clause.titleAR}
                </h3>
                <div className="whitespace-pre-line text-justify text-[13.5px] leading-7 text-slate-900">
                  {renderedBody}
                </div>
                {isInventoryClause && (
                  <div className="pt-2 text-[13px] font-bold flex items-center justify-between border-t border-dashed border-slate-300">
                    <span>الطرف الثاني (المستأجر) مستلم على سبيل الأمانة: ........................</span>
                    <span>الطرف الأول (المؤجر): ........................</span>
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {/* Signatures Block */}
        <footer className="contract-clause-block pt-6 mt-6 border-t border-slate-300 space-y-5 break-inside-avoid">
          <h3 className="text-center font-extrabold text-lg underline underline-offset-4">
            التوقيعات
          </h3>
          <div className="grid grid-cols-2 gap-8 text-[14px] pt-2 pb-6">
            <div className="space-y-3">
              <p className="font-extrabold text-center">الطرف الأول (المؤجر)</p>
              <p>
                الاسم: <span className="font-bold">{landlord.nameAR || '........................'}</span>
              </p>
              <p>التوقيع: ........................................</p>
            </div>
            <div className="space-y-3">
              <p className="font-extrabold text-center">الطرف الثاني (المستأجر)</p>
              <p>
                الاسم: <span className="font-bold">{tenant.nameAR || '........................'}</span>
              </p>
              <p>التوقيع: ........................................</p>
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 border-t border-slate-200 pt-2">
            <span>Contract Ref: {contract.contractNumber}</span>
            <span>Unit: {contract.unitSnapshot.unitCode}</span>
          </div>
          <p dir="ltr" className="text-[10px] text-slate-500 italic text-center pt-1">
            Administrative record only — does not replace stamped legal leases or official ETA electronic receipts.
          </p>
        </footer>
      </div>
    </div>
  );
};
