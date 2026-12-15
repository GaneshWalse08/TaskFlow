import { createContext, useContext } from 'react';

export const LiveContext = createContext('connecting');
export const useLiveStatus = () => useContext(LiveContext);
