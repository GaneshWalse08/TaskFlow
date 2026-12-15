import { z } from 'zod';

// Zod normally tests whether it may generate code, which the security policy forbids
// and reports. Schemas test this when they are created, so import this file first.
z.config({ jitless: true });
