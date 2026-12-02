import { parseSignedAmount, roundCents } from "@/lib/ledger";

export interface ParsedTransaction {
  item: string;
  deposit: number;
  withdrawal: number;
}

export interface ParsedStatement {
  startingBalance: number | null;
  transactions: ParsedTransaction[];
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseStatementNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isParenNegative = trimmed.startsWith("(") && trimmed.endsWith(")");
  const normalized = isParenNegative ? `-${trimmed.slice(1, -1)}` : trimmed;
  return parseSignedAmount(normalized);
}

function findColumn(headers: string[], patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((p) => p.test(h)));
}

export function parseCsvStatement(text: string): ParsedStatement {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { startingBalance: null, transactions: [] };
  }

  const firstLine = lines[0] ?? "";
  const delimiter = firstLine.includes("\t") ? "\t" : ",";
  const headers = splitDelimitedLine(firstLine, delimiter).map((h) => h.toLowerCase());

  const descCol = findColumn(headers, [
    /\b(description|item|merchant|payee|memo|details|name|transaction)\b/,
  ]);
  const depositCol = findColumn(headers, [/\b(deposit|credit|inflow|amount\s*in)\b/]);
  const withdrawalCol = findColumn(headers, [/\b(withdrawal|debit|charge|outflow|amount\s*out)\b/]);
  const amountCol = findColumn(headers, [/^amount$/, /\b(amount|net)\b/]);
  const balanceCol = findColumn(headers, [/\b(balance|running)\b/]);

  if (depositCol === -1 && withdrawalCol === -1 && amountCol === -1) {
    return { startingBalance: null, transactions: [] };
  }

  let startingBalance: number | null = null;
  let firstRowBalance: number | null = null;
  const transactions: ParsedTransaction[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const cells = splitDelimitedLine(line, delimiter);
    const rawItem = descCol !== -1 ? (cells[descCol] ?? "") : (cells[0] ?? "");
    const item = rawItem.trim();

    if (/^(starting|beginning|opening|previous)\s+balance/i.test(item)) {
      const balVal =
        (balanceCol !== -1 ? parseStatementNumber(cells[balanceCol]) : null) ??
        (amountCol !== -1 ? parseStatementNumber(cells[amountCol]) : null);
      if (balVal !== null) startingBalance = balVal;
      continue;
    }

    let deposit = 0;
    let withdrawal = 0;

    if (depositCol !== -1 || withdrawalCol !== -1) {
      const depVal = depositCol !== -1 ? parseStatementNumber(cells[depositCol]) : null;
      const wdVal = withdrawalCol !== -1 ? parseStatementNumber(cells[withdrawalCol]) : null;
      if (depVal !== null && depVal > 0) deposit = roundCents(depVal);
      if (wdVal !== null && wdVal !== 0) withdrawal = roundCents(Math.abs(wdVal));
    } else if (amountCol !== -1) {
      const amt = parseStatementNumber(cells[amountCol]);
      if (amt !== null) {
        if (amt > 0) deposit = roundCents(amt);
        else if (amt < 0) withdrawal = roundCents(Math.abs(amt));
      }
    }

    if (deposit === 0 && withdrawal === 0) continue;

    if (firstRowBalance === null && balanceCol !== -1) {
      const rowBal = parseStatementNumber(cells[balanceCol]);
      if (rowBal !== null) firstRowBalance = rowBal;
    }

    transactions.push({
      item: item || (deposit > 0 ? "Deposit" : "Withdrawal"),
      deposit,
      withdrawal,
    });
  }

  if (startingBalance === null && firstRowBalance !== null && transactions.length > 0) {
    const first = transactions[0];
    if (first) {
      startingBalance = roundCents(firstRowBalance - first.deposit + first.withdrawal);
    }
  }

  return { startingBalance, transactions };
}