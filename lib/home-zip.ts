import { zipCommunity } from './geo/nearby';

// A home ZIP lives only in this browser, under the signed-in account, and
// only after the parent saves it. It never goes into a URL, request or log.
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;
const key = (account: string) => 'campfit:home-zip:v1:' + account;
const valid = (zip: string) => /^\d{5}$/.test(zip) && !!zipCommunity(zip);

export function browserStore(): Store {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readHomeZip(store: Store, account: string) {
  if (!account) return;
  try {
    const zip = store?.getItem(key(account)) ?? '';
    return valid(zip) ? zip : undefined;
  } catch {
    return undefined;
  }
}

export function saveHomeZip(store: Store, account: string, zip: string) {
  if (!account || !valid(zip)) return false;
  try {
    store?.setItem(key(account), zip);
    return !!store;
  } catch {
    return false;
  }
}

/** True once no ZIP is kept for this account; false if the browser refused. */
export function removeHomeZip(store: Store, account: string) {
  try {
    store?.removeItem(key(account));
    return store?.getItem(key(account)) == null;
  } catch {
    return false;
  }
}
