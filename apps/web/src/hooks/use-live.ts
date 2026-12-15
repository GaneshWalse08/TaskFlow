import { createContext, useContext } from 'react';

/** 'polling' means the live connection is down, and pages refresh on a timer instead. */
export type LiveStatus = 'live' | 'connecting' | 'polling';

export const LiveContext = createContext<LiveStatus>('connecting');
export const useLiveStatus = () => useContext(LiveContext);
