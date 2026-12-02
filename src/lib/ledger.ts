export interface LedgerTransaction {
  id: string;
  item: string;
  deposit: number;
  withdrawal: number;
}

export interface ComputedTransaction extends LedgerTransaction {
  runningBalance: number;
}

export interface LedgerState {
  startingBalance: number;
  transactions: LedgerTransaction[];
}

export interface LedgerSummary {
  rows: ComputedTransaction[];
  depositsTotal: number;
  withdrawalsTotal: number;
  endingBalance: number;
}

const STORAGE_KEY = "clearledger.state.v1";

export const DEFAULT_LEDGER_STATE: LedgerState = {
  startingBalance: 2500,
  transactions: [
    { id: "tx-1", item: "Direct deposit — Payroll", deposit: 1850, withdrawal: 0 },
    { id: "tx-2", item: "Monthly apartment rent", deposit: 0, withdrawal: 1250 },
    { id: "tx-3", item: "Grocery market", deposit: 0, withdrawal: 142.65 },
    { id: "tx-4", item: "Client invoice #104", deposit: 420, withdrawal: 0 },
  ],
};

export function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return roundCents(parsed);
}

export function parseSignedAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;
  return roundCents(parsed);
}

export function computeLedger(
  startingBalance: number,
  transactions: LedgerTransaction[],
): LedgerSummary {
  let running = roundCents(startingBalance);
  let depositsTotal = 0;
  let withdrawalsTotal = 0;

  const rows: ComputedTransaction[] = transactions.map((tx) => {
    const deposit = tx.deposit > 0 ? roundCents(tx.deposit) : 0;
    const withdrawal = tx.withdrawal > 0 ? roundCents(tx.withdrawal) : 0;
    depositsTotal = roundCents(depositsTotal + deposit);
    withdrawalsTotal = roundCents(withdrawalsTotal + withdrawal);
    running = roundCents(running + deposit - withdrawal);
    return { ...tx, deposit, withdrawal, runningBalance: running };
  });

  return {
    rows,
    depositsTotal,
    withdrawalsTotal,
    endingBalance: running,
  };
}

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(value: number): string {
  return currencyFormatter.format(value);
}

export function formatInputNumber(value: number): string {
  return value === 0 ? "" : value.toFixed(2);
}

export function loadLedgerState(): LedgerState {
  if (typeof window === "undefined") return DEFAULT_LEDGER_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LEDGER_STATE;
    const parsed = JSON.parse(raw) as Partial<LedgerState>;
    if (typeof parsed.startingBalance !== "number" || !Array.isArray(parsed.transactions)) {
      return DEFAULT_LEDGER_STATE;
    }
    return {
      startingBalance: roundCents(parsed.startingBalance),
      transactions: parsed.transactions.filter(
        (t): t is LedgerTransaction =>
          typeof t?.id === "string" &&
          typeof t?.item === "string" &&
          typeof t?.deposit === "number" &&
          typeof t?.withdrawal === "number",
      ),
    };
  } catch {
    return DEFAULT_LEDGER_STATE;
  }
}

export function saveLedgerState(state: LedgerState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}