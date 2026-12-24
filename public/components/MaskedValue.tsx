import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export const PRIVACY_STORAGE_KEY = 'forecaster_privacy_masked';
const PRIVACY_EVENT_NAME = 'forecaster-privacy-change';

interface PrivacyContextValue {
  isPrivacyMasked: boolean;
  setPrivacyMasked: (next: boolean) => void;
  togglePrivacyMask: () => void;
}

const PrivacyContext = createContext<PrivacyContextValue>({
  isPrivacyMasked: false,
  setPrivacyMasked: () => {},
  togglePrivacyMask: () => {}
});

function readStoredPrivacyMask(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PRIVACY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export const PrivacyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isPrivacyMasked, setIsPrivacyMasked] = useState<boolean>(() => readStoredPrivacyMask());

  const setPrivacyMasked = useCallback((next: boolean) => {
    setIsPrivacyMasked(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PRIVACY_STORAGE_KEY, next ? 'true' : 'false');
        window.dispatchEvent(new CustomEvent(PRIVACY_EVENT_NAME, { detail: { masked: next } }));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, []);

  const togglePrivacyMask = useCallback(() => {
    setIsPrivacyMasked(prev => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(PRIVACY_STORAGE_KEY, next ? 'true' : 'false');
          window.dispatchEvent(new CustomEvent(PRIVACY_EVENT_NAME, { detail: { masked: next } }));
        } catch {
          // Ignore storage errors
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        togglePrivacyMask();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === PRIVACY_STORAGE_KEY) {
        setIsPrivacyMasked(e.newValue === 'true');
      }
    };

    const handleCustom = (e: Event) => {
      const custom = e as CustomEvent<{ masked?: boolean }>;
      if (typeof custom?.detail?.masked === 'boolean') {
        setIsPrivacyMasked(custom.detail.masked);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('storage', handleStorage);
    window.addEventListener(PRIVACY_EVENT_NAME, handleCustom);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(PRIVACY_EVENT_NAME, handleCustom);
    };
  }, [togglePrivacyMask]);

  return (
    <PrivacyContext.Provider value={{ isPrivacyMasked, setPrivacyMasked, togglePrivacyMask }}>
      {children}
    </PrivacyContext.Provider>
  );
};

export function usePrivacy(): PrivacyContextValue {
  return useContext(PrivacyContext);
}

interface MaskedValueProps {
  value?: React.ReactNode;
  children?: React.ReactNode;
  maskText?: string;
  className?: string;
  as?: 'span' | 'div' | 'p';
}

export const MaskedValue: React.FC<MaskedValueProps> = ({
  value,
  children,
  maskText = '••••••',
  className = '',
  as = 'span'
}) => {
  const { isPrivacyMasked } = usePrivacy();
  const content = isPrivacyMasked ? maskText : (children ?? value ?? '—');

  const classes = `${className} tabular-nums`.trim();
  if (as === 'div') {
    return (
      <div className={classes} aria-label={isPrivacyMasked ? 'Masked for privacy' : undefined}>
        {content}
      </div>
    );
  }
  if (as === 'p') {
    return (
      <p className={classes} aria-label={isPrivacyMasked ? 'Masked for privacy' : undefined}>
        {content}
      </p>
    );
  }
  return (
    <span className={classes} aria-label={isPrivacyMasked ? 'Masked for privacy' : undefined}>
      {content}
    </span>
  );
};
