'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

/** Keep actions that require a client handler disabled until it is attached. */
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
