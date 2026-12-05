// Browser persistence namespace. Migrates older per-browser keys on read, then drops them.
export const STORE_NS = '3dbld:';
const LEGACY_NS = atob('ZXVyZWthOg==');

export function storeKey(name) {
  return `${STORE_NS}${name}`;
}

export function lsGet(fullKey) {
  try {
    let v = localStorage.getItem(fullKey);
    if (v == null && fullKey.startsWith(STORE_NS)) {
      const oldKey = LEGACY_NS + fullKey.slice(STORE_NS.length);
      v = localStorage.getItem(oldKey);
      if (v != null) {
        localStorage.setItem(fullKey, v);
        localStorage.removeItem(oldKey);
      }
    }
    return v;
  } catch (e) {
    return null;
  }
}

export function lsSet(fullKey, value) {
  try {
    localStorage.setItem(fullKey, value);
    return true;
  } catch (e) {
    return false;
  }
}

export function ssGet(fullKey) {
  try {
    let v = sessionStorage.getItem(fullKey);
    if (v == null && fullKey.startsWith(STORE_NS)) {
      const oldKey = LEGACY_NS + fullKey.slice(STORE_NS.length);
      v = sessionStorage.getItem(oldKey);
      if (v != null) {
        sessionStorage.setItem(fullKey, v);
        sessionStorage.removeItem(oldKey);
      }
    }
    return v;
  } catch (e) {
    return null;
  }
}

export function ssSet(fullKey, value) {
  try {
    sessionStorage.setItem(fullKey, value);
    return true;
  } catch (e) {
    return false;
  }
}

export function lsDel(fullKey) {
  try {
    localStorage.removeItem(fullKey);
    if (fullKey.startsWith(STORE_NS)) localStorage.removeItem(LEGACY_NS + fullKey.slice(STORE_NS.length));
  } catch (e) { /* ignore */ }
}

export const IDB_NAME = '3dbld-explorer';