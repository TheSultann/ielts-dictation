import { cloneScopeData, sanitizeProfile, sanitizeScopeData } from "./merge";
import type { LocalPersistenceDriver, LocalScopeData } from "./types";

const DEFAULT_DB_NAME = "ielts_dictation_storage";
const DEFAULT_STORE_NAME = "scopes";
const DEFAULT_KEY_PREFIX = "ielts_dictation";
const DB_VERSION = 1;

export interface BrowserPersistenceOptions {
  dbName?: string;
  keyPrefix?: string;
  idbFactory?: IDBFactory | null;
  localStorage?: Storage | null;
}

export class InMemoryPersistenceDriver implements LocalPersistenceDriver {
  private readonly store = new Map<string, LocalScopeData>();

  async readScope(scopeKey: string): Promise<LocalScopeData | null> {
    const existing = this.store.get(scopeKey);
    return existing ? cloneScopeData(existing) : null;
  }

  async writeScope(scopeKey: string, data: LocalScopeData): Promise<void> {
    this.store.set(scopeKey, cloneScopeData(data));
  }

  async deleteScope(scopeKey: string): Promise<void> {
    this.store.delete(scopeKey);
  }
}

export class BrowserPersistenceDriver implements LocalPersistenceDriver {
  private readonly dbName: string;
  private readonly keyPrefix: string;
  private readonly idbFactory: IDBFactory | null;
  private readonly webStorage: Storage | null;
  private readonly memoryFallback = new Map<string, LocalScopeData>();
  private readonly dirtyMemoryScopes = new Set<string>();
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: BrowserPersistenceOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.keyPrefix = options.keyPrefix ?? DEFAULT_KEY_PREFIX;
    this.idbFactory =
      options.idbFactory !== undefined
        ? options.idbFactory
        : typeof indexedDB !== "undefined"
          ? indexedDB
          : null;
    this.webStorage =
      options.localStorage !== undefined
        ? options.localStorage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
  }

  private profileKey(scopeKey: string): string {
    return `${this.keyPrefix}:profile:${scopeKey}`;
  }

  private fallbackScopeKey(scopeKey: string): string {
    return `${this.keyPrefix}:fallback:${scopeKey}`;
  }

  private openDb(): Promise<IDBDatabase> {
    if (!this.idbFactory) {
      return Promise.reject(new Error("IndexedDB is unavailable"));
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }

    const factory = this.idbFactory;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = factory.open(this.dbName, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(DEFAULT_STORE_NAME)) {
            db.createObjectStore(DEFAULT_STORE_NAME);
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          db.onclose = () => {
            this.dbPromise = null;
          };
          resolve(db);
        };
        request.onerror = () => {
          this.dbPromise = null;
          reject(request.error ?? new Error("Failed to open IndexedDB"));
        };
        request.onblocked = () => {
          this.dbPromise = null;
          reject(new Error("IndexedDB open blocked"));
        };
      } catch (err) {
        this.dbPromise = null;
        reject(err);
      }
    });

    return this.dbPromise;
  }

  private async idbGet(scopeKey: string): Promise<unknown> {
    const db = await this.openDb();
    return new Promise<unknown>((resolve, reject) => {
      try {
        const tx = db.transaction(DEFAULT_STORE_NAME, "readonly");
        const store = tx.objectStore(DEFAULT_STORE_NAME);
        const req = store.get(scopeKey);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () =>
          reject(req.error ?? new Error("IndexedDB read failed"));
      } catch (err) {
        this.dbPromise = null;
        reject(err);
      }
    });
  }

  private async idbPut(scopeKey: string, data: LocalScopeData): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(DEFAULT_STORE_NAME, "readwrite");
        const store = tx.objectStore(DEFAULT_STORE_NAME);
        const req = store.put(data, scopeKey);
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(req.error ?? new Error("IndexedDB write failed"));
      } catch (err) {
        this.dbPromise = null;
        reject(err);
      }
    });
  }

  private async idbDelete(scopeKey: string): Promise<void> {
    const db = await this.openDb();
    return new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(DEFAULT_STORE_NAME, "readwrite");
        const store = tx.objectStore(DEFAULT_STORE_NAME);
        const req = store.delete(scopeKey);
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(req.error ?? new Error("IndexedDB delete failed"));
      } catch (err) {
        this.dbPromise = null;
        reject(err);
      }
    });
  }

  private safeGetLocalStorage(key: string): string | null {
    if (!this.webStorage) {
      return null;
    }
    try {
      return this.webStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private safeSetLocalStorage(key: string, value: string): boolean {
    if (!this.webStorage) {
      return false;
    }
    try {
      this.webStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  private safeRemoveLocalStorage(key: string): void {
    if (!this.webStorage) {
      return;
    }
    try {
      this.webStorage.removeItem(key);
    } catch {
      // Ignore storage access failures in private/restricted browsers.
    }
  }

  async readScope(scopeKey: string): Promise<LocalScopeData | null> {
    if (this.dirtyMemoryScopes.has(scopeKey)) {
      const dirtyMem = this.memoryFallback.get(scopeKey);
      if (dirtyMem) {
        return cloneScopeData(dirtyMem);
      }
    }

    const fallbackRaw = this.safeGetLocalStorage(this.fallbackScopeKey(scopeKey));
    if (fallbackRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(fallbackRaw);
        return sanitizeScopeData(parsed);
      } catch {
        // Corrupted fallback JSON; fall through to IndexedDB / memory.
      }
    }

    if (this.idbFactory) {
      try {
        const idbValue = await this.idbGet(scopeKey);
        if (idbValue !== null && idbValue !== undefined) {
          return sanitizeScopeData(idbValue);
        }
      } catch {
        // Fall through to memory / profile mirror fallback.
      }
    }

    const mem = this.memoryFallback.get(scopeKey);
    if (mem) {
      return cloneScopeData(mem);
    }

    const profileRaw = this.safeGetLocalStorage(this.profileKey(scopeKey));
    if (profileRaw !== null) {
      try {
        const parsedProfile: unknown = JSON.parse(profileRaw);
        const recovered = sanitizeScopeData({ profile: sanitizeProfile(parsedProfile) });
        return recovered;
      } catch {
        return null;
      }
    }

    return null;
  }

  async writeScope(scopeKey: string, data: LocalScopeData): Promise<void> {
    const snapshot = cloneScopeData(data);
    this.memoryFallback.set(scopeKey, snapshot);

    // Always keep lightweight profile/streak mirror in localStorage for instant access.
    this.safeSetLocalStorage(
      this.profileKey(scopeKey),
      JSON.stringify(snapshot.profile)
    );

    if (this.idbFactory) {
      try {
        await this.idbPut(scopeKey, snapshot);
        this.dirtyMemoryScopes.delete(scopeKey);
        this.safeRemoveLocalStorage(this.fallbackScopeKey(scopeKey));
        return;
      } catch {
        // Fall back to localStorage full scope snapshot if IndexedDB fails.
      }
    }

    const wroteFallback = this.safeSetLocalStorage(
      this.fallbackScopeKey(scopeKey),
      JSON.stringify(snapshot)
    );
    if (wroteFallback) {
      this.dirtyMemoryScopes.delete(scopeKey);
    } else {
      this.dirtyMemoryScopes.add(scopeKey);
    }
  }

  async deleteScope(scopeKey: string): Promise<void> {
    this.memoryFallback.delete(scopeKey);
    this.dirtyMemoryScopes.delete(scopeKey);
    this.safeRemoveLocalStorage(this.profileKey(scopeKey));
    this.safeRemoveLocalStorage(this.fallbackScopeKey(scopeKey));

    if (this.idbFactory) {
      try {
        await this.idbDelete(scopeKey);
      } catch {
        // Ignore IndexedDB errors when clearing scope.
      }
    }
  }
}

export function createDefaultPersistenceDriver(): LocalPersistenceDriver {
  if (typeof indexedDB !== "undefined" || typeof localStorage !== "undefined") {
    return new BrowserPersistenceDriver();
  }
  return new InMemoryPersistenceDriver();
}
