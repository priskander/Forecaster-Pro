import type {
  AuditAction,
  AuditEventPayload,
  UserSession
} from '../types/propertyReceipt';
import { DEMO_MEMORY_TOKEN } from '../utils/storageSecurity';

const OFFLINE_QUEUE_KEY = 'pi_audit_logger_offline_queue_v1';
const MAX_QUEUED_EVENTS = 100;

export interface AuditLogInput {
  actor: Pick<UserSession, 'id' | 'name' | 'roles'>;
  action: AuditAction;
  targetId: string;
  changes: {
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  };
}

export interface AuditLogResult {
  event: AuditEventPayload;
  persistedRemote: boolean;
  queuedOffline: boolean;
}

export interface AuditLoggerAdapterOptions {
  endpoint?: string;
  getToken: () => string;
}

function generateEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `evt_${crypto.randomUUID()}`;
  }
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Modular AuditLoggerService adapter connected to the existing Audit Log endpoint
 * with a resilient local fallback queue for offline/transient failures.
 */
export class AuditLoggerService {
  private readonly endpoint: string;
  private readonly getToken: () => string;

  constructor(options: AuditLoggerAdapterOptions) {
    this.endpoint = options.endpoint || '/api/audit-logs';
    this.getToken = options.getToken;
  }

  public buildEvent(input: AuditLogInput): AuditEventPayload {
    return {
      eventId: generateEventId(),
      timestamp: new Date().toISOString(),
      actor: {
        userId: String(input.actor.id),
        userName: String(input.actor.name),
        roles: Array.isArray(input.actor.roles) ? [...input.actor.roles] : []
      },
      action: input.action,
      targetId: String(input.targetId),
      changes: {
        before: input.changes?.before ? { ...input.changes.before } : null,
        after: input.changes?.after ? { ...input.changes.after } : null
      }
    };
  }

  public getOfflineQueue(): AuditEventPayload[] {
    try {
      const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveOfflineQueue(events: AuditEventPayload[]): void {
    try {
      const bounded = events.slice(0, MAX_QUEUED_EVENTS);
      if (bounded.length === 0) {
        window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
      } else {
        window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(bounded));
      }
    } catch {
      // Ignore storage quota issues cleanly
    }
  }

  private enqueueOffline(event: AuditEventPayload): void {
    const queue = this.getOfflineQueue();
    if (!queue.some(e => e.eventId === event.eventId)) {
      queue.unshift(event);
      this.saveOfflineQueue(queue);
    }
  }

  public async logEvent(input: AuditLogInput): Promise<AuditLogResult> {
    const event = this.buildEvent(input);
    const token = this.getToken();

    if (token === DEMO_MEMORY_TOKEN) {
      return { event, persistedRemote: false, queuedOffline: false };
    }

    if (!token || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      this.enqueueOffline(event);
      return { event, persistedRemote: false, queuedOffline: true };
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (token !== '__cookie__') {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(this.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(event)
      });

      if (!res.ok) {
        if (res.status >= 500) {
          this.enqueueOffline(event);
          return { event, persistedRemote: false, queuedOffline: true };
        }
        return { event, persistedRemote: false, queuedOffline: false };
      }

      const data = await res.json();
      return {
        event: (data?.event as AuditEventPayload) || event,
        persistedRemote: true,
        queuedOffline: false
      };
    } catch {
      this.enqueueOffline(event);
      return { event, persistedRemote: false, queuedOffline: true };
    }
  }

  public async flushOfflineQueue(): Promise<{ flushed: number; remaining: number }> {
    const token = this.getToken();
    const queue = this.getOfflineQueue();
    if (!token || token === DEMO_MEMORY_TOKEN || queue.length === 0) {
      return { flushed: 0, remaining: queue.length };
    }

    const remaining: AuditEventPayload[] = [];
    let flushed = 0;

    // Flush oldest-first so chronological ordering is preserved
    for (const ev of [...queue].reverse()) {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        };
        if (token !== '__cookie__') {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(this.endpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers,
          body: JSON.stringify(ev)
        });
        if (res.ok) {
          flushed += 1;
        } else {
          remaining.unshift(ev);
        }
      } catch {
        remaining.unshift(ev);
      }
    }

    this.saveOfflineQueue(remaining);
    return { flushed, remaining: remaining.length };
  }

  public async fetchHistory(filters?: {
    action?: string;
    search?: string;
    limit?: number;
  }): Promise<AuditEventPayload[]> {
    const token = this.getToken();
    if (!token) {
      throw new Error('Authentication required to read Audit Log history.');
    }

    const params = new URLSearchParams();
    if (filters?.action) params.set('action', filters.action);
    if (filters?.search) params.set('search', filters.search);
    if (filters?.limit) params.set('limit', String(filters.limit));

    const query = params.toString();
    const url = query ? `${this.endpoint}?${query}` : this.endpoint;

    const headers: Record<string, string> = {};
    if (token !== '__cookie__') {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(url, {
      credentials: 'same-origin',
      headers
    });

    const data = await res.json();
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Unable to fetch audit log records.');
    }

    return Array.isArray(data.events) ? data.events : [];
  }
}
