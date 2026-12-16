'use client';

import { useEffect, useState } from 'react';
import { agentConnectionStartedSchema } from '@athlete-panel/contracts';

const prefix = '#code=';

/** Both sign-in and approval read the code once, without saving it in browser storage. */
export function useAgentApprovalCode() {
  const [code] = useState(() => {
    if (typeof window === 'undefined') return '';
    const { hash } = window.location;
    if (!hash.startsWith(prefix)) return '';
    const value = hash.slice(prefix.length).toUpperCase();
    return agentConnectionStartedSchema.shape.code.safeParse(value).data ?? '';
  });
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!hash.startsWith(prefix)) return;
    window.history.replaceState(window.history.state, '', pathname + search);
  }, []);
  return code;
}
