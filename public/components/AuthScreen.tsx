import React, { useState } from 'react';
import { Building2, KeyRound, Lock, Mail, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';
import { propertyApi } from '../services/propertyApi';
import type { UserSession } from '../types/propertyReceipt';
import { LegalModal, type LegalTab } from './LegalModal';

interface AuthScreenProps {
  demoModeEnabled: boolean;
  onAuthenticated: (token: string, user: UserSession) => void;
  onEnterDemo?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ demoModeEnabled, onAuthenticated, onEnterDemo }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [legalConsent, setLegalConsent] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('terms');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isDemoQueryExplicit =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('demo') === 'true';

  const openLegal = (tab: LegalTab) => {
    setLegalModalTab(tab);
    setLegalModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === 'register' && !legalConsent) {
      setError('Please read and agree to the Terms of Service, Privacy Policy, and Medical & Financial Disclaimers.');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await propertyApi.login(email.trim(), password);
        onAuthenticated(res.token, res.user);
      } else {
        const legalAcceptedAt = new Date().toISOString();
        const res = await propertyApi.register(name.trim(), email.trim(), password, legalAcceptedAt);
        if (res.requiresEmailConfirmation || !res.token) {
          setNotice(res.message || 'Account created! Please confirm your email from your inbox, then sign in.');
          return;
        }
        onAuthenticated(res.token, res.user);
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed. Check your credentials and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const response = await propertyApi.demoLogin();
      onAuthenticated(response.token, response.user);
    } catch (err: any) {
      setError(err?.message || 'Demo login is unavailable.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {/* Left Editorial Column */}
        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-7 sm:p-9 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-mono uppercase tracking-widest text-slate-400">Landlord Ledger</p>
                <h1 className="text-lg font-bold tracking-tight text-white">Property Governance Suite</h1>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <h2 className="text-2xl font-bold tracking-tight text-white leading-snug">
                Bilingual Property &amp; Receipt Governance
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Issue verified English &amp; Arabic rental receipts, customize fee modules, dispatch tenant copies, and enforce role-based audit accountability.
              </p>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-800 text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Dynamic privilege resolution across receipts, templates, dispatch &amp; administration.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>AI-assisted bilingual clause drafting and payment extraction.</span>
              </div>
            </div>
          </div>

          <div className="pt-8 text-[11px] font-mono text-slate-400 flex items-center justify-between">
            <span>منصة إدارة العقارات والإيصالات</span>
            <a href="/" className="text-slate-300 hover:text-white underline underline-offset-4">
              Ledger Home
            </a>
          </div>
        </div>

        {/* Right Authentication Form */}
        <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-center">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-6">
            <div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                {mode === 'login' ? 'Sign in to workspace' : 'Create landlord workspace'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {mode === 'login'
                  ? 'Access permissions resolve dynamically from your assigned account roles.'
                  : 'Provisions a private workspace with Owner roles and audit trail integration.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setNotice(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setNotice(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Register Account
            </button>
          </div>

          {notice && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300 space-y-2">
              <p>{error}</p>
              {error.toLowerCase().includes('local') || error.toLowerCase().includes('connection') ? (
                <a
                  href="/"
                  className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-[11px] font-bold text-red-700 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40"
                >
                  Open Offline Local Ledger &rarr;
                </a>
              ) : null}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <UserPlus className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g., Full Legal Name"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Password
                </label>
                {mode === 'register' && (
                  <span className="text-[11px] text-slate-500">Min 8 chars, upper, lower, number, symbol</span>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full pl-9 pr-16 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {mode === 'register' && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                <label className="flex items-start gap-2.5 cursor-pointer text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={legalConsent}
                    onChange={e => setLegalConsent(e.target.checked)}
                    required
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 shrink-0 cursor-pointer"
                  />
                  <span>
                    I have read and agree to the{' '}
                    <button
                      type="button"
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        openLegal('terms');
                      }}
                      className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Terms of Service
                    </button>
                    ,{' '}
                    <button
                      type="button"
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        openLegal('privacy');
                      }}
                      className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Privacy Policy (including cross-border cloud storage)
                    </button>
                    , and{' '}
                    <button
                      type="button"
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        openLegal('disclaimers');
                      }}
                      className="font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Medical &amp; Financial Disclaimers
                    </button>
                    .
                  </span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (mode === 'register' && !legalConsent)}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Workspace'}</span>
            </button>
          </form>

          {(onEnterDemo || (demoModeEnabled && isDemoQueryExplicit)) && (
            <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Try interactive preview</span>
                <span className="block text-[11px]">Synthetic sample data in memory only</span>
              </div>
              <button
                type="button"
                data-testid="try-demo-btn"
                disabled={submitting}
                onClick={() => {
                  if (onEnterDemo) {
                    onEnterDemo();
                  } else {
                    handleDemoSignIn();
                  }
                }}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                Try Demo
              </button>
            </div>
          )}
        </div>
      </div>
      <LegalModal open={legalModalOpen} initialTab={legalModalTab} onClose={() => setLegalModalOpen(false)} />
    </div>
  );
};
