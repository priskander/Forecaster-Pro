import React from 'react';
import type { ContractTenantSnapshot, LeaseContractRecord } from '../types/propertyReceipt';
import { interpolateContractBody } from '../utils/contractTemplate';
import { MaskedValue } from './MaskedValue';

interface ContractDocumentSheetProps {
  contract: LeaseContractRecord;
  compactPreview?: boolean;
  viewMode?: 'bilingual' | 'ar' | 'en';
}

export const ContractDocumentSheet: React.FC<ContractDocumentSheetProps> = ({
  contract,
  compactPreview = false,
  viewMode = 'bilingual'
}) => {
  const enabledClauses = [...(contract.clauses || [])]
    .filter(c => c.enabled !== false)
    .sort((a, b) => a.order - b.order);

  const landlord = contract.landlordSnapshot;
  const coTenants: ContractTenantSnapshot[] =
    Array.isArray(contract.tenantSnapshots) && contract.tenantSnapshots.length > 0
      ? contract.tenantSnapshots
      : [contract.tenantSnapshot];

  const showArabic = viewMode === 'bilingual' || viewMode === 'ar';
  const showEnglish = viewMode === 'bilingual' || viewMode === 'en';

  return (
    <div
      id="printable-contract-sheet"
      dir={viewMode === 'en' ? 'ltr' : 'rtl'}
      className={`${viewMode === 'en' ? '' : 'font-arabic '}bg-white text-slate-950 border-2 border-slate-900 p-1.5 mx-auto ${
        compactPreview ? 'max-w-[780px]' : 'max-w-[820px]'
      }`}
    >
      <div className="border border-slate-900 p-5 sm:p-8 space-y-5 leading-relaxed text-[14px]">
        {showArabic && (
          <>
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

            {/* Party 2: Single Tenant or Multiple Co-Tenants */}
            <section className="space-y-2.5 text-[14px]" data-testid="contract-ar-tenants">
              {coTenants.length > 1 && (
                <div className="flex items-center justify-between gap-4">
                  <p className="font-extrabold">
                    ثانياً: السادة المستأجرون متضامنون ({coTenants.length}):
                  </p>
                  <span className="font-extrabold text-[14px] shrink-0">(طرف ثان مستأجرون)</span>
                </div>
              )}
              {coTenants.map((t, idx) => (
                <div
                  key={`${t.tenantId || t.nameAR || 'tenant'}_${idx}`}
                  className={coTenants.length > 1 ? 'pr-3 border-r-2 border-slate-300 space-y-1' : 'space-y-1'}
                >
                  <p>
                    <span className="font-extrabold">
                      {coTenants.length > 1 ? `(${idx + 1}) السيد / ` : 'ثانياً: السيد / '}
                    </span>
                    <span className="font-bold">{t.nameAR || '................................'}</span>
                    {' — '}
                    <span>{t.nationalityAR || 'مصري الجنسية'}</span>
                    {t.religionAR ? ` — ${t.religionAR}` : ''}
                  </p>
                  <p>
                    ومقيم في: <span className="font-semibold">{t.addressAR || '................................'}</span>
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <p>
                      ويحمل رقم قومي /{' '}
                      <span className="font-bold tabular-nums tracking-wide">
                        <MaskedValue value={t.nationalId || '........................'} maskText="••••••••••••••" />
                      </span>
                      {t.idIssuePlace ? ` — ${t.idIssuePlace}` : ''}
                      {t.phone ? (
                        <>
                          {' — هاتف: '}
                          <span dir="ltr" className="font-mono font-bold tabular-nums">
                            <MaskedValue value={t.phone} maskText="••••••••••" />
                          </span>
                        </>
                      ) : null}
                    </p>
                    {coTenants.length === 1 && (
                      <span className="font-extrabold text-[14px] shrink-0">(طرف ثان مستأجر)</span>
                    )}
                  </div>
                </div>
              ))}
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
          </>
        )}

        {/* English Lease & Co-Tenants Schedule */}
        {showEnglish && (
          <section
            dir="ltr"
            data-testid="contract-en-summary"
            className={`space-y-4 text-[13px] ${
              showArabic ? 'pt-5 mt-5 border-t-2 border-slate-900 break-inside-avoid' : ''
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-300 pb-2">
              <div>
                <h2 className="text-base font-extrabold uppercase tracking-wide text-slate-950">
                  Furnished Lease Summary (English)
                </h2>
                <p className="text-[11px] font-mono text-slate-600">
                  Contract #{contract.contractNumber} · Unit {contract.unitSnapshot.unitNumber || contract.unitSnapshot.unitCode} · {contract.status}
                </p>
              </div>
              <p className="text-[11px] font-mono text-slate-700 tabular-nums">
                Term: {contract.startDate} → {contract.endDate}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-slate-300 bg-slate-50 space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  First Party — Landlord
                </p>
                <p className="font-bold text-slate-900">{landlord.nameAR || '—'}</p>
                <p className="font-mono text-[11px] text-slate-700 tabular-nums">
                  National ID: <MaskedValue value={landlord.nationalId || '—'} maskText="••••••••••••••" />
                </p>
                {(landlord.phone || landlord.instapayPhone) && (
                  <p className="font-mono text-[11px] text-slate-700 tabular-nums">
                    Phone: <MaskedValue value={landlord.phone || landlord.instapayPhone} maskText="••••••••••" />
                  </p>
                )}
              </div>

              <div className="p-3 rounded-lg border border-slate-300 bg-slate-50 space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Leased Unit &amp; Financial Terms
                </p>
                <p className="font-bold text-slate-900">
                  {contract.unitSnapshot.unitCode} · {contract.unitSnapshot.addressAR || '—'}
                </p>
                <p className="font-mono text-[11px] text-slate-700 tabular-nums">
                  Monthly Rent: {Number(contract.unitSnapshot.monthlyRent || 0).toLocaleString('en-US')} {contract.unitSnapshot.currency} · Deposit:{' '}
                  {Number(contract.unitSnapshot.securityDeposit || 0).toLocaleString('en-US')} {contract.unitSnapshot.currency}
                </p>
                <p className="text-[11px] text-slate-600">
                  Floor: {contract.unitSnapshot.floorNumber || '—'}
                </p>
              </div>
            </div>

            <div className="border border-slate-300 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
                  Second Party — Registered {coTenants.length > 1 ? `Co-Tenants (${coTenants.length})` : 'Tenant'}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left py-2 px-3 font-semibold">#</th>
                    <th className="text-left py-2 px-3 font-semibold">Tenant Name</th>
                    <th className="text-left py-2 px-3 font-semibold">National ID</th>
                    <th className="text-left py-2 px-3 font-semibold">Phone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {coTenants.map((t, idx) => (
                    <tr key={`${t.tenantId || t.nameAR || 'en_t'}_${idx}`}>
                      <td className="py-2 px-3 font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{t.nameAR || '—'}</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-800">
                        <MaskedValue value={t.nationalId || '—'} maskText="••••••••••••••" />
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-800">
                        <MaskedValue value={t.phone || '—'} maskText="••••••••••" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!showArabic && (
              <div className="space-y-4 pt-2">
                {enabledClauses.map(clause => (
                  <article key={clause.id} className="contract-clause-block space-y-1.5 break-inside-avoid">
                    <h3 className="font-bold text-sm text-slate-950 border-b border-slate-200 pb-1">
                      {clause.order}. {clause.titleEN || clause.titleAR}
                    </h3>
                    <div dir="rtl" className="font-arabic whitespace-pre-line text-justify text-[13px] leading-6 text-slate-800">
                      {interpolateContractBody(clause.bodyAR, contract)}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Signatures Block */}
        <footer className="contract-clause-block pt-6 mt-6 border-t border-slate-300 space-y-5 break-inside-avoid">
          <h3 className="text-center font-extrabold text-lg underline underline-offset-4">
            {viewMode === 'en' ? 'Authorized Signatures' : 'التوقيعات (Signatures)'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-[13.5px] pt-2 pb-6">
            <div className="space-y-2 p-3 rounded-lg border border-slate-200">
              <p className="font-extrabold text-center">
                {viewMode === 'en' ? 'First Party (Landlord)' : 'الطرف الأول (المؤجر)'}
              </p>
              <p>
                {viewMode === 'en' ? 'Name: ' : 'الاسم: '}
                <span className="font-bold">{landlord.nameAR || '........................'}</span>
              </p>
              <p className="font-mono text-xs tabular-nums">
                ID: <MaskedValue value={landlord.nationalId || '—'} maskText="••••••••••••••" />
              </p>
              <p>{viewMode === 'en' ? 'Signature: ........................................' : 'التوقيع: ........................................'}</p>
            </div>
            {coTenants.map((t, idx) => (
              <div key={`sig_${t.tenantId || t.nameAR}_${idx}`} className="space-y-2 p-3 rounded-lg border border-slate-200">
                <p className="font-extrabold text-center">
                  {viewMode === 'en'
                    ? `Second Party — Tenant${coTenants.length > 1 ? ` #${idx + 1}` : ''}`
                    : `الطرف الثاني (${coTenants.length > 1 ? `مستأجر ${idx + 1}` : 'المستأجر'})`}
                </p>
                <p>
                  {viewMode === 'en' ? 'Name: ' : 'الاسم: '}
                  <span className="font-bold">{t.nameAR || '........................'}</span>
                </p>
                <p className="font-mono text-xs tabular-nums">
                  ID: <MaskedValue value={t.nationalId || '—'} maskText="••••••••••••••" />
                  {t.phone ? (
                    <>
                      {' · '}
                      <MaskedValue value={t.phone} maskText="••••••••••" />
                    </>
                  ) : null}
                </p>
                <p>{viewMode === 'en' ? 'Signature: ........................................' : 'التوقيع: ........................................'}</p>
              </div>
            ))}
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

