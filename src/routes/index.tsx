import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  computeLedger,
  DEFAULT_LEDGER_STATE,
  formatCurrency,
  formatInputNumber,
  loadLedgerState,
  parseAmount,
  parseSignedAmount,
  saveLedgerState,
  type LedgerState,
} from "@/lib/ledger";
import { parseCsvStatement, type ParsedStatement } from "@/lib/statement-parser";
import { parseStatementWithAI } from "@/lib/statement.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ClearLedger — Running Balance Calculator" },
      {
        name: "description",
        content: "Track deposits, withdrawals, running balance, and ending balance in a live bank-style ledger.",
      },
      { property: "og:title", content: "ClearLedger — Running Balance Calculator" },
      {
        property: "og:description",
        content: "Track deposits, withdrawals, running balance, and ending balance in a live bank-style ledger.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const [state, setState] = useState<LedgerState>(DEFAULT_LEDGER_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [startingInput, setStartingInput] = useState(() => DEFAULT_LEDGER_STATE.startingBalance.toFixed(2));
  const [startingError, setStartingError] = useState<string | null>(null);

  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [newItem, setNewItem] = useState("");
  const [newDeposit, setNewDeposit] = useState("");
  const [newWithdrawal, setNewWithdrawal] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const parseWithAI = useServerFn(parseStatementWithAI);

  useEffect(() => {
    const loaded = loadLedgerState();
    setState(loaded);
    setStartingInput(loaded.startingBalance.toFixed(2));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) saveLedgerState(state);
  }, [hydrated, state]);

  const summary = useMemo(
    () => computeLedger(state.startingBalance, state.transactions),
    [state.startingBalance, state.transactions],
  );

  const handleStartingChange = (value: string) => {
    setStartingInput(value);
    const parsed = parseSignedAmount(value);
    if (parsed === null) {
      setStartingError("Enter a valid number");
      return;
    }
    setStartingError(null);
    setState((prev) => ({ ...prev, startingBalance: parsed }));
  };

  const handleStartingBlur = () => {
    const parsed = parseSignedAmount(startingInput);
    if (parsed !== null) setStartingInput(parsed.toFixed(2));
  };

  const updateItem = (id: string, item: string) => {
    setState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((tx) => (tx.id === id ? { ...tx, item } : tx)),
    }));
  };

  const shownAmount = (id: string, field: "deposit" | "withdrawal", value: number) => {
    const key = `${id}:${field}`;
    return Object.prototype.hasOwnProperty.call(amountDrafts, key)
      ? amountDrafts[key]!
      : formatInputNumber(value);
  };

  const updateAmount = (id: string, field: "deposit" | "withdrawal", raw: string) => {
    const parsed = parseAmount(raw);
    if (parsed === null) return;
    setState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((tx) => {
        if (tx.id !== id) return tx;
        if (field === "deposit") {
          return { ...tx, deposit: parsed, withdrawal: parsed > 0 ? 0 : tx.withdrawal };
        }
        return { ...tx, withdrawal: parsed, deposit: parsed > 0 ? 0 : tx.deposit };
      }),
    }));
  };

  const removeRow = (id: string) => {
    setState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((tx) => tx.id !== id),
    }));
  };

  const handleAddTransaction = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newItem.trim();
    if (!trimmed) {
      setFormError("Enter an item description.");
      return;
    }
    const dep = parseAmount(newDeposit);
    const wd = parseAmount(newWithdrawal);
    if (dep === null || wd === null) {
      setFormError("Amounts must be 0 or greater.");
      return;
    }
    if (dep === 0 && wd === 0) {
      setFormError("Enter a deposit or withdrawal amount.");
      return;
    }
    setFormError(null);
    const id = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setState((prev) => ({
      ...prev,
      transactions: [...prev.transactions, { id, item: trimmed, deposit: dep, withdrawal: wd }],
    }));
    setNewItem("");
    setNewDeposit("");
    setNewWithdrawal("");
    itemInputRef.current?.focus();
  };

  const applyParsedStatement = (parsed: ParsedStatement, fileName: string) => {
    if (parsed.transactions.length === 0) {
      setUploadStatus({ kind: "error", text: `No transactions found in ${fileName}.` });
      return;
    }
    const stamp = Date.now();
    const imported = parsed.transactions.map((tx, idx) => ({
      id: `tx-${stamp}-${idx}`,
      item: tx.item,
      deposit: tx.deposit,
      withdrawal: tx.withdrawal,
    }));
    setState((prev) => ({
      startingBalance: parsed.startingBalance !== null ? parsed.startingBalance : prev.startingBalance,
      transactions: imported,
    }));
    if (parsed.startingBalance !== null) {
      setStartingInput(parsed.startingBalance.toFixed(2));
      setStartingError(null);
    }
    setUploadStatus({
      kind: "ok",
      text: `Imported ${imported.length} transaction${imported.length === 1 ? "" : "s"} from ${fileName}.`,
    });
  };

  const handleStatementUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      setUploadStatus({ kind: "error", text: "Statement file must be 10 MB or smaller." });
      return;
    }

    setUploading(true);
    setUploadStatus(null);

    try {
      const lowerName = file.name.toLowerCase();
      const isTabular = lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || file.type === "text/csv";

      if (isTabular) {
        const text = await file.text();
        const localParsed = parseCsvStatement(text);
        if (localParsed.transactions.length > 0) {
          applyParsedStatement(localParsed, file.name);
          return;
        }
        const aiResult = await parseWithAI({
          data: { fileName: file.name, mimeType: file.type || "text/csv", textContent: text },
        });
        if (!aiResult.ok) {
          setUploadStatus({ kind: "error", text: aiResult.error });
          return;
        }
        applyParsedStatement(aiResult.data, file.name);
        return;
      }

      const isText = lowerName.endsWith(".txt") || file.type === "text/plain";
      if (isText) {
        const text = await file.text();
        const aiResult = await parseWithAI({
          data: { fileName: file.name, mimeType: "text/plain", textContent: text },
        });
        if (!aiResult.ok) {
          setUploadStatus({ kind: "error", text: aiResult.error });
          return;
        }
        applyParsedStatement(aiResult.data, file.name);
        return;
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });

      const mimeType = file.type || (lowerName.endsWith(".pdf") ? "application/pdf" : "image/png");
      const aiResult = await parseWithAI({
        data: { fileName: file.name, mimeType, dataUrl },
      });
      if (!aiResult.ok) {
        setUploadStatus({ kind: "error", text: aiResult.error });
        return;
      }
      applyParsedStatement(aiResult.data, file.name);
    } catch {
      setUploadStatus({ kind: "error", text: "Could not read that statement file. Please try again." });
    } finally {
      setUploading(false);
    }
  };

  return (
    <main className="min-h-screen bg-background px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">ClearLedger</h1>
            <p className="text-sm text-muted-foreground">Bank-style running balance calculator</p>
          </div>
          <div className="flex items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.pdf,.png,.jpg,.jpeg,.webp,.txt"
              onChange={handleStatementUpload}
              aria-label="Upload bank statement"
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {uploading ? "Reading statement…" : "Upload Statement"}
            </button>
          </div>
        </header>

        {uploadStatus && (
          <p
            role="status"
            className={`rounded-md border px-3.5 py-2 text-sm ${
              uploadStatus.kind === "error"
                ? "border-destructive/30 bg-withdrawal-muted text-destructive"
                : "border-deposit/30 bg-deposit-muted text-deposit"
            }`}
          >
            {uploadStatus.text}
          </p>
        )}

        <section aria-label="Account summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-card p-4">
            <label htmlFor="starting-balance" className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Starting Balance
            </label>
            <div className="mt-1.5 flex items-baseline gap-1">
              <span className="font-ledger text-lg text-muted-foreground">$</span>
              <input
                id="starting-balance"
                type="text"
                inputMode="decimal"
                value={startingInput}
                onChange={(e) => handleStartingChange(e.target.value)}
                onBlur={handleStartingBlur}
                aria-invalid={startingError !== null}
                className="font-ledger w-full bg-transparent text-2xl font-semibold text-foreground outline-none focus:text-primary"
              />
            </div>
            {startingError && <p className="mt-1 text-xs text-destructive">{startingError}</p>}
          </div>

          <div className="rounded-lg border border-border bg-card p-4">
            <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Deposits Total
            </span>
            <output data-testid="deposits-total" className="font-ledger mt-1.5 block text-2xl font-semibold text-deposit">
              +{formatCurrency(summary.depositsTotal)}
            </output>
          </div>

          <div className="rounded-lg border border-border bg-card p-4">
            <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Withdrawals Total
            </span>
            <output data-testid="withdrawals-total" className="font-ledger mt-1.5 block text-2xl font-semibold text-withdrawal">
              −{formatCurrency(summary.withdrawalsTotal)}
            </output>
          </div>

          <div className="rounded-lg border border-primary/25 bg-card p-4">
            <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Ending Balance
            </span>
            <output
              data-testid="ending-balance"
              className={`font-ledger mt-1.5 block text-2xl font-bold ${
                summary.endingBalance < 0 ? "text-withdrawal" : "text-foreground"
              }`}
            >
              {formatCurrency(summary.endingBalance)}
            </output>
          </div>
        </section>

        <section aria-label="Transactions" className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="hidden grid-cols-[1fr_7.5rem_7.5rem_8.5rem_2.5rem] gap-2 border-b border-border bg-surface-subtle px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid">
            <span>Item</span>
            <span className="text-right">Deposit</span>
            <span className="text-right">Withdrawal</span>
            <span className="text-right">Balance</span>
            <span className="sr-only">Remove</span>
          </div>

          <div className="divide-y divide-border">
            {summary.rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                No transactions yet. Add one below to calculate your running balance.
              </p>
            ) : (
              summary.rows.map((row) => (
                <div
                  key={row.id}
                  className="grid grid-cols-1 gap-2 px-4 py-3 transition-colors hover:bg-surface-subtle/60 sm:grid-cols-[1fr_7.5rem_7.5rem_8.5rem_2.5rem] sm:items-center"
                >
                  <input
                    type="text"
                    aria-label="Transaction item"
                    value={row.item}
                    onChange={(e) => updateItem(row.id, e.target.value)}
                    className="w-full rounded px-2 py-1 text-sm font-medium text-foreground outline-none focus:bg-accent"
                  />
                  <div className="grid grid-cols-2 gap-2 sm:contents">
                    <label className="flex flex-col sm:block">
                      <span className="text-[11px] text-muted-foreground sm:hidden">Deposit</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        aria-label={`Deposit for ${row.item}`}
                        value={shownAmount(row.id, "deposit", row.deposit)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setAmountDrafts((prev) => ({ ...prev, [`${row.id}:deposit`]: raw }));
                          updateAmount(row.id, "deposit", raw);
                        }}
                        onBlur={() => {
                          const key = `${row.id}:deposit`;
                          const raw = amountDrafts[key];
                          if (raw !== undefined) updateAmount(row.id, "deposit", raw);
                          setAmountDrafts((prev) => {
                            const next = { ...prev };
                            delete next[key];
                            return next;
                          });
                        }}
                        className="font-ledger w-full rounded px-2 py-1 text-right text-sm text-deposit outline-none placeholder:text-muted-foreground/40 focus:bg-deposit-muted"
                      />
                    </label>
                    <label className="flex flex-col sm:block">
                      <span className="text-[11px] text-muted-foreground sm:hidden">Withdrawal</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        aria-label={`Withdrawal for ${row.item}`}
                        value={shownAmount(row.id, "withdrawal", row.withdrawal)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setAmountDrafts((prev) => ({ ...prev, [`${row.id}:withdrawal`]: raw }));
                          updateAmount(row.id, "withdrawal", raw);
                        }}
                        onBlur={() => {
                          const key = `${row.id}:withdrawal`;
                          const raw = amountDrafts[key];
                          if (raw !== undefined) updateAmount(row.id, "withdrawal", raw);
                          setAmountDrafts((prev) => {
                            const next = { ...prev };
                            delete next[key];
                            return next;
                          });
                        }}
                        className="font-ledger w-full rounded px-2 py-1 text-right text-sm text-withdrawal outline-none placeholder:text-muted-foreground/40 focus:bg-withdrawal-muted"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between sm:contents">
                    <span
                      className={`font-ledger px-2 text-right text-sm font-semibold ${
                        row.runningBalance < 0 ? "text-withdrawal" : "text-foreground"
                      }`}
                    >
                      <span className="mr-2 font-sans text-xs font-normal text-muted-foreground sm:hidden">Balance</span>
                      {formatCurrency(row.runningBalance)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      aria-label={`Remove ${row.item}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-withdrawal-muted hover:text-withdrawal"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAddTransaction} className="border-t border-border bg-surface-subtle p-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_7.5rem_7.5rem_auto] sm:items-center">
              <input
                ref={itemInputRef}
                type="text"
                placeholder="Add item (e.g., Utility bill, Bonus)"
                aria-label="New transaction item"
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                className="h-9 rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-ring/20"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="Deposit +"
                aria-label="New deposit amount"
                value={newDeposit}
                onChange={(e) => {
                  setNewDeposit(e.target.value);
                  if (e.target.value) setNewWithdrawal("");
                }}
                className="font-ledger h-9 rounded-md border border-input bg-card px-3 text-right text-sm text-deposit outline-none focus:border-deposit focus:ring-2 focus:ring-deposit/20"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="Withdrawal −"
                aria-label="New withdrawal amount"
                value={newWithdrawal}
                onChange={(e) => {
                  setNewWithdrawal(e.target.value);
                  if (e.target.value) setNewDeposit("");
                }}
                className="font-ledger h-9 rounded-md border border-input bg-card px-3 text-right text-sm text-withdrawal outline-none focus:border-withdrawal focus:ring-2 focus:ring-withdrawal/20"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>
            {formError && <p className="mt-2 text-xs text-destructive">{formError}</p>}
          </form>
        </section>
      </div>
    </main>
  );
}
