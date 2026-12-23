import type { CustodyDecision } from './custodyLedger';

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });
