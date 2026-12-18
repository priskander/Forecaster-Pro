import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Plus, Sparkles, X } from 'lucide-react';
import { propertyApi } from '../services/propertyApi';
import type { PropertyReceipt, PropertyUnit, TenantProfile, UserSession } from '../types/propertyReceipt';
import { STANDARD_FURNISHED_INVENTORY_ITEMS } from '../utils/contractTemplate';
import { canWriteWorkspaceRecords, hasPrivilege } from '../utils/privileges';
import { mergeWorkspaceProperties } from '../utils/propertyStore';
import { maskSensitiveId } from '../utils/storageSecurity';
import { MaskedValue, usePrivacy } from './MaskedValue';

interface PortfolioOverviewProps {
  token: string;
  user: UserSession;
  properties: PropertyUnit[];
  tenants?: TenantProfile[];
  receipts: PropertyReceipt[];
  onPropertyAdded: (unit: PropertyUnit) => void;
  onPropertyUpdated: (unit: PropertyUnit) => void;
  onCreateReceiptForProperty: (unit: PropertyUnit) => void;
  onCreateContractForProperty?: (unit: PropertyUnit) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const PortfolioOverview: React.FC<PortfolioOverviewProps> = ({
  token,
  user,
  properties: rawProperties,
  tenants = [],
  receipts,
  onPropertyAdded,
  onPropertyUpdated,
  onCreateReceiptForProperty,
  onCreateContractForProperty,
  onNotify
}) => {
  const { isPrivacyMasked } = usePrivacy();
  const canCreate = hasPrivilege(user, 'receipt:create');
  const canEdit = hasPrivilege(user, 'receipt:edit_data');

  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRefresh = () => setRefreshTick(t => t + 1);
    window.addEventListener('forecaster:rental-workspace-refresh', onRefresh);
    return () => window.removeEventListener('forecaster:rental-workspace-refresh', onRefresh);
  }, []);

  const properties = useMemo(
    () => mergeWorkspaceProperties(rawProperties, user?.id, user?.email, user?.isDemo),
    [rawProperties, user?.id, user?.email, user?.isDemo, refreshTick]
  );

  const [showModal, setShowModal] = useState(false);
  const [editingUnit, setEditingUnit] = useState<PropertyUnit | null>(null);
  const [saving, setSaving] = useState(false);

  const [aiBrief, setAiBrief] = useState<string>('');
  const [loadingBrief, setLoadingBrief] = useState(false);

  const [code, setCode] = useState('');
  const [nameEN, setNameEN] = useState('');
  const [nameAR, setNameAR] = useState('');
  const [addressEN, setAddressEN] = useState('');
  const [addressAR, setAddressAR] = useState('');
  const [unitNumber, setUnitNumber] = useState('');
  const [floorNumber, setFloorNumber] = useState('');
  const [usagePurposeAR, setUsagePurposeAR] = useState('كسكن عائلي');
  const [unitType, setUnitType] = useState<PropertyUnit['unitType']>('Residential');
  const [monthlyRent, setMonthlyRent] = useState('0');
  const [defaultSecurityDeposit, setDefaultSecurityDeposit] = useState('0');
  const [currency, setCurrency] = useState<PropertyUnit['currency']>('EGP');
  const [status, setStatus] = useState<PropertyUnit['status']>('Occupied');
  const [tenantId, setTenantId] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantEmail, setTenantEmail] = useState('');
  const [tenantNationalId, setTenantNationalId] = useState('');
  const [tenantIdIssuePlace, setTenantIdIssuePlace] = useState('');
  const [tenantNationalityAR, setTenantNationalityAR] = useState('مصري الجنسية');
  const [tenantReligionAR, setTenantReligionAR] = useState('');
  const [tenantAddressAR, setTenantAddressAR] = useState('');
  const [inventoryText, setInventoryText] = useState('');

  const paidTotal = receipts
    .filter(r => r.status === 'Paid')
    .reduce((acc, r) => acc + Number(r.totalAmount || 0), 0);
  const pendingTotal = receipts
    .filter(r => r.status === 'Pending' || r.status === 'Overdue')
    .reduce((acc, r) => acc + Number(r.totalAmount || 0), 0);
  const depositTotal = receipts.reduce((acc, r) => acc + Number(r.securityDepositAmount || 0), 0);
  const occupiedCount = properties.filter(p => p.status === 'Occupied').length;
  const occupancyRate = properties.length > 0 ? Math.round((occupiedCount / properties.length) * 100) : 0;

  const openAddModal = () => {
    setEditingUnit(null);
    setCode(`PI-${properties.length + 101}`);
    setNameEN('');
    setNameAR('');
    setAddressEN('');
    setAddressAR('');
    setUnitNumber('');
    setFloorNumber('');
    setUsagePurposeAR('كسكن عائلي');
    setUnitType('Residential');
    setMonthlyRent('');
    setDefaultSecurityDeposit('');
    setCurrency('EGP');
    setStatus('Occupied');
    setTenantId('');
    setTenantName('');
    setTenantPhone('');
    setTenantEmail('');
    setTenantNationalId('');
    setTenantIdIssuePlace('');
    setTenantNationalityAR('مصري الجنسية');
    setTenantReligionAR('');
    setTenantAddressAR('');
    setInventoryText('');
    setShowModal(true);
  };

  const openEditModal = (unit: PropertyUnit) => {
    setEditingUnit(unit);
    setCode(unit.code);
    setNameEN(unit.nameEN);
    setNameAR(unit.nameAR);
    setAddressEN(unit.addressEN);
    setAddressAR(unit.addressAR);
    setUnitNumber(unit.unitNumber || unit.code);
    setFloorNumber(unit.floorNumber || '');
    setUsagePurposeAR(unit.usagePurposeAR || 'كسكن عائلي');
    setUnitType(unit.unitType);
    setMonthlyRent(String(unit.monthlyRent));
    setDefaultSecurityDeposit(String(unit.defaultSecurityDeposit ?? unit.monthlyRent ?? 0));
    setCurrency(unit.currency);
    setStatus(unit.status);
    setTenantId(unit.tenantId || '');
    setTenantName(unit.tenantName);
    setTenantPhone(unit.tenantPhone);
    setTenantEmail(unit.tenantEmail);
    setTenantNationalId(unit.tenantNationalId || '');
    setTenantIdIssuePlace(unit.tenantIdIssuePlace || '');
    setTenantNationalityAR(unit.tenantNationalityAR || 'مصري الجنسية');
    setTenantReligionAR(unit.tenantReligionAR || '');
    setTenantAddressAR(unit.tenantAddressAR || '');
    setInventoryText((unit.inventoryItems || []).join('\n'));
    setShowModal(true);
  };

  const handleSelectRegisteredTenant = (selectedId: string) => {
    setTenantId(selectedId);
    const found = tenants.find(t => t.id === selectedId);
    if (!found) return;
    setTenantName(found.fullName);
    setTenantPhone(found.phone);
    setTenantEmail(found.email);
    setTenantNationalId(found.nationalId);
    setTenantIdIssuePlace(found.idIssuePlace);
    setTenantNationalityAR(found.nationalityAR || 'مصري الجنسية');
    setTenantReligionAR(found.religionAR || '');
    setTenantAddressAR(found.addressAR || '');
  };

  const handleSaveProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    const requiredPriv = editingUnit ? canEdit : canCreate;
    if (!canWriteWorkspaceRecords(user) || !requiredPriv) {
      onNotify('error', 'Read-only viewer role cannot modify property units directly. Submit a change request instead.');
      return;
    }
    setSaving(true);
    try {
      const payload: Partial<PropertyUnit> = {
        code,
        nameEN,
        nameAR,
        addressEN,
        addressAR,
        unitNumber: unitNumber || code,
        floorNumber,
        usagePurposeAR,
        unitType,
        monthlyRent: Number(monthlyRent) || 0,
        defaultSecurityDeposit: Number(defaultSecurityDeposit || monthlyRent) || 0,
        currency,
        status,
        tenantId,
        tenantIds: tenantId ? [tenantId] : [],
        tenantName,
        tenantPhone,
        tenantEmail,
        tenantNationalId,
        tenantIdIssuePlace,
        tenantNationalityAR,
        tenantReligionAR,
        tenantAddressAR,
        inventoryItems: inventoryText
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean)
      };
      const scope = { id: user?.id, email: user?.email, isDemo: Boolean(user?.isDemo) };
      if (editingUnit) {
        const res = await propertyApi.updateProperty(token, editingUnit.id, payload, scope);
        onPropertyUpdated(res.property);
        onNotify('success', `Updated property unit ${res.property.code}.`);
      } else {
        const res = await propertyApi.createProperty(token, payload, scope);
        onPropertyAdded(res.property);
        onNotify('success', `Added property unit ${res.property.code}.`);
      }
      setShowModal(false);
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to save property unit.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateAiBrief = async () => {
    setLoadingBrief(true);
    try {
      const res = await propertyApi.geminiAssist(token, 'portfolio_brief');
      setAiBrief(res.brief || 'No brief returned.');
    } catch (err: any) {
      onNotify('error', err?.message || 'Unable to generate AI portfolio brief.');
    } finally {
      setLoadingBrief(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Structured Metric Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-700 rounded-2xl bg-white dark:bg-slate-800 shadow-sm divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-700">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Collected Revenue</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            <MaskedValue value={paidTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} maskText="••••••" />{' '}
            <span className="text-xs font-normal text-slate-500">EGP</span>
          </p>
          <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-1">
            <MaskedValue value={receipts.filter(r => r.status === 'Paid').length} maskText="••" /> settled receipts
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending &amp; Overdue</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            <MaskedValue value={pendingTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} maskText="••••••" />{' '}
            <span className="text-xs font-normal text-slate-500">EGP</span>
          </p>
          <p className="text-xs text-amber-600 dark:text-amber-400 font-medium mt-1">
            <MaskedValue value={receipts.filter(r => r.status === 'Pending' || r.status === 'Overdue').length} maskText="••" /> awaiting collection
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Security Deposits Recorded</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            <MaskedValue value={depositTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} maskText="••••••" />{' '}
            <span className="text-xs font-normal text-slate-500">EGP</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Escrow &amp; lease custody</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Portfolio Occupancy</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            <MaskedValue value={`${occupancyRate}%`} maskText="••%" />
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            <MaskedValue value={`${occupiedCount} of ${properties.length}`} maskText="•• of ••" /> units leased
          </p>
        </div>
      </div>

      {/* Gemini Executive Brief Panel */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1.5 flex-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              AI Portfolio Collection Brief
            </h3>
          </div>
          {aiBrief ? (
            <div className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed pt-1">
              {aiBrief}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generate an instant financial summary across your active leases, overdue balances, and vacant units.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={handleGenerateAiBrief}
          disabled={loadingBrief}
          className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0 whitespace-nowrap cursor-pointer"
        >
          {loadingBrief ? 'Analyzing...' : aiBrief ? 'Refresh Brief' : 'Generate AI Brief'}
        </button>
      </div>

      {/* Property Directory Table */}
      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Property &amp; Unit Portfolio</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Managed residential and commercial portfolio units.
            </p>
          </div>
          {(canCreate || canEdit) && (
            <button
              type="button"
              onClick={openAddModal}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Unit</span>
            </button>
          )}
        </div>

        {properties.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">No properties registered yet</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Add your first residential or commercial unit to begin issuing bilingual receipts and lease contracts. All entries save automatically and can be backed up as JSON anytime.
            </p>
            {(canCreate || canEdit) && (
              <button
                type="button"
                onClick={openAddModal}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Add First Property
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-left py-2.5 px-4 font-semibold">Code</th>
                  <th className="text-left py-2.5 px-4 font-semibold">Property / Unit</th>
                  <th className="text-left py-2.5 px-4 font-semibold">Tenant</th>
                  <th className="text-left py-2.5 px-4 font-semibold">Status</th>
                  <th className="text-right py-2.5 px-4 font-semibold">Monthly Rent</th>
                  <th className="text-right py-2.5 px-4 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {properties.map(unit => (
                  <tr key={unit.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {unit.code}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900 dark:text-white">{unit.nameEN}</p>
                      <p dir="rtl" className="font-arabic text-[11px] text-slate-500 text-left">
                        {unit.nameAR}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-800 dark:text-slate-200">{unit.tenantName || '—'}</p>
                      {unit.tenantPhone && (
                        <p className="text-[11px] font-mono text-slate-500">
                          <MaskedValue value={unit.tenantPhone} maskText="••••••••••" />
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${
                          unit.status === 'Occupied'
                            ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40'
                            : unit.status === 'Vacant'
                            ? 'border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40'
                            : 'border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40'
                        }`}
                      >
                        {unit.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                      <MaskedValue value={Number(unit.monthlyRent || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} maskText="••••••" /> {unit.currency || 'EGP'}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {canCreate && typeof window !== 'undefined' && typeof (window as any).openRentalPaymentModalFromSuite === 'function' && (
                        <button
                          type="button"
                          onClick={() =>
                            (window as any).openRentalPaymentModalFromSuite({
                              propertyId: unit.id,
                              unitCode: unit.code,
                              property: unit.nameEN || unit.code,
                              tenantName: unit.tenantName,
                              phone: unit.tenantPhone,
                              email: unit.tenantEmail,
                              monthlyRent: unit.monthlyRent
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] cursor-pointer"
                        >
                          💳 Pay
                        </button>
                      )}
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => onCreateReceiptForProperty(unit)}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-[11px] cursor-pointer"
                        >
                          Issue Receipt
                        </button>
                      )}
                      {canCreate && onCreateContractForProperty && (
                        <button
                          type="button"
                          onClick={() => onCreateContractForProperty(unit)}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold text-[11px] cursor-pointer"
                        >
                          Draft Contract
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(unit)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-[11px] cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Property Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {editingUnit ? `Edit Unit ${editingUnit.code}` : 'Add Property Unit'}
              </h4>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProperty} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Unit Code</label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Type</label>
                  <select
                    value={unitType}
                    onChange={e => setUnitType(e.target.value as PropertyUnit['unitType'])}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Residential">Residential</option>
                    <option value="Commercial">Commercial</option>
                    <option value="Office">Office</option>
                    <option value="Villa">Villa</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Occupancy Status</label>
                  <select
                    value={status}
                    onChange={e => setStatus(e.target.value as PropertyUnit['status'])}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Occupied">Occupied</option>
                    <option value="Vacant">Vacant</option>
                    <option value="Maintenance">Maintenance</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Unit Name (English)</label>
                  <input
                    type="text"
                    required
                    value={nameEN}
                    onChange={e => setNameEN(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Unit Name (Arabic)</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={nameAR}
                    onChange={e => setNameAR(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Apt / Unit No. (رقم الشقة)</label>
                  <input
                    type="text"
                    value={unitNumber}
                    onChange={e => setUnitNumber(e.target.value)}
                    placeholder="e.g., Unit 101"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Floor (الدور)</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={floorNumber}
                    onChange={e => setFloorNumber(e.target.value)}
                    placeholder="الثالث فوق الأرضي"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Usage Purpose (الغرض)</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={usagePurposeAR}
                    onChange={e => setUsagePurposeAR(e.target.value)}
                    placeholder="كسكن عائلي"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Address (English)</label>
                  <input
                    type="text"
                    value={addressEN}
                    onChange={e => setAddressEN(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Address (Arabic - عنوان العقار)</label>
                  <input
                    dir="rtl"
                    type="text"
                    value={addressAR}
                    onChange={e => setAddressAR(e.target.value)}
                    placeholder="e.g., Street, District, City"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Monthly Rent</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={monthlyRent}
                    onChange={e => setMonthlyRent(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Security Deposit (التأمين)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={defaultSecurityDeposit}
                    onChange={e => setDefaultSecurityDeposit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">Currency</label>
                  <select
                    value={currency}
                    onChange={e => setCurrency(e.target.value as PropertyUnit['currency'])}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="EGP">EGP</option>
                    <option value="USD">USD</option>
                    <option value="SAR">SAR</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
              </div>

              {/* Tenant Assignment & National ID Info */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-950/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-800 dark:text-slate-200">
                    Tenant &amp; National ID Details (for Auto-Fill Contracts)
                  </p>
                  {tenants.length > 0 && (
                    <select
                      value={tenantId}
                      onChange={e => handleSelectRegisteredTenant(e.target.value)}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    >
                      <option value="">Pick Registered Tenant...</option>
                      {tenants.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.fullName} {t.nationalId ? `(${isPrivacyMasked ? '••••••••' : maskSensitiveId(t.nationalId)})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Tenant Full Name</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={tenantName}
                      onChange={e => setTenantName(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Tenant National ID</label>
                    <input
                      type="text"
                      value={tenantNationalId}
                      onChange={e => setTenantNationalId(e.target.value)}
                      placeholder="e.g., 14-digit National ID"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">ID Issue Place</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={tenantIdIssuePlace}
                      onChange={e => setTenantIdIssuePlace(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Nationality &amp; Religion</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        dir="rtl"
                        type="text"
                        value={tenantNationalityAR}
                        onChange={e => setTenantNationalityAR(e.target.value)}
                        placeholder="مصري الجنسية"
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic"
                      />
                      <input
                        dir="rtl"
                        type="text"
                        value={tenantReligionAR}
                        onChange={e => setTenantReligionAR(e.target.value)}
                        placeholder="مسلم الديانة"
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Tenant ID Address (AR)</label>
                    <input
                      dir="rtl"
                      type="text"
                      value={tenantAddressAR}
                      onChange={e => setTenantAddressAR(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-arabic"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Tenant Phone / WhatsApp</label>
                    <input
                      type="tel"
                      value={tenantPhone}
                      onChange={e => setTenantPhone(e.target.value)}
                      placeholder="+000-000-0000"
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Tenant Email</label>
                    <input
                      type="email"
                      value={tenantEmail}
                      onChange={e => setTenantEmail(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* Unit Furnishings & Inventory Checklist */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold text-slate-600 dark:text-slate-400">
                    Unit Furnishings &amp; Inventory (Clause 12 - one item per line)
                  </label>
                  <button
                    type="button"
                    onClick={() => setInventoryText(STANDARD_FURNISHED_INVENTORY_ITEMS.join('\n'))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    Load Standard Furnished Checklist
                  </button>
                </div>
                <textarea
                  dir="rtl"
                  rows={3}
                  value={inventoryText}
                  onChange={e => setInventoryText(e.target.value)}
                  placeholder="أدخل منقولات الشقة المفروشة سطر لكل بند..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-arabic"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Property'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
