import { createServerFn } from "@tanstack/react-start";
import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { z } from "zod";
import { roundCents } from "@/lib/ledger";
import type { ParsedStatement } from "@/lib/statement-parser";

const UploadInputSchema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(120),
  dataUrl: z.string().max(15_000_000).optional(),
  textContent: z.string().max(500_000).optional(),
});

const ExtractedStatementSchema = z.object({
  startingBalance: z.number().nullable(),
  transactions: z.array(
    z.object({
      item: z.string(),
      deposit: z.number(),
      withdrawal: z.number(),
    }),
  ),
});

export type ParseStatementResult =
  | { ok: true; data: ParsedStatement }
  | { ok: false; error: string };

const STATEMENT_PROMPT = `Extract the bank or financial statement into a ledger.
Rules:
- Extract startingBalance if a beginning/opening/previous balance is shown; otherwise return null.
- Extract every transaction row in chronological order.
- For each transaction, set item to a concise description, deposit to a non-negative number (0 if it is a withdrawal), and withdrawal to a non-negative number (0 if it is a deposit).
- Exclude summary/total/ending-balance rows from transactions.`;

export const parseStatementWithAI = createServerFn({ method: "POST" })
  .inputValidator((input: z.infer<typeof UploadInputSchema>) => UploadInputSchema.parse(input))
  .handler(async ({ data }): Promise<ParseStatementResult> => {
    const content: Array<
      | { type: "input_text"; text: string }
      | { type: "input_image"; image_url: string; detail: "high" }
      | { type: "input_file"; file_data: string; filename: string }
    > = [{ type: "input_text", text: STATEMENT_PROMPT }];

    if (data.mimeType.startsWith("image/") && data.dataUrl) {
      content.push({
        type: "input_image",
        image_url: data.dataUrl,
        detail: "high",
      });
    } else if (data.mimeType === "application/pdf" && data.dataUrl) {
      content.push({
        type: "input_file",
        file_data: data.dataUrl,
        filename: data.fileName,
      });
    } else if (data.textContent) {
      content.push({
        type: "input_text",
        text: `Statement file (${data.fileName}):\n\n${data.textContent}`,
      });
    } else {
      return { ok: false, error: "Unsupported statement format. Upload a PDF, CSV, or image." };
    }

    try {
      const stream = await streamResponse({
        model: "openai/gpt-6-astra",
        input: [{ role: "user", content }],
        text: {
          format: {
            type: "json_schema",
            name: "bank_statement_ledger",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["startingBalance", "transactions"],
              properties: {
                startingBalance: { type: ["number", "null"] },
                transactions: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["item", "deposit", "withdrawal"],
                    properties: {
                      item: { type: "string" },
                      deposit: { type: "number" },
                      withdrawal: { type: "number" },
                    },
                  },
                },
              },
            },
          },
        },
      });

      let outputText = "";
      for await (const event of stream) {
        if (event.type === "response.output_text.delta") {
          outputText += event.delta;
        } else if (event.type === "response.output_text.done" && !outputText) {
          outputText = event.text;
        }
      }

      if (!outputText.trim()) {
        return { ok: false, error: "Could not read any transactions from that statement." };
      }

      const parsed = ExtractedStatementSchema.parse(JSON.parse(outputText));
      const transactions = parsed.transactions
        .map((tx) => ({
          item: tx.item.trim() || (tx.deposit > 0 ? "Deposit" : "Withdrawal"),
          deposit: tx.deposit > 0 ? roundCents(tx.deposit) : 0,
          withdrawal: tx.withdrawal > 0 ? roundCents(Math.abs(tx.withdrawal)) : 0,
        }))
        .filter((tx) => tx.deposit > 0 || tx.withdrawal > 0);

      return {
        ok: true,
        data: {
          startingBalance:
            parsed.startingBalance !== null ? roundCents(parsed.startingBalance) : null,
          transactions,
        },
      };
    } catch (err) {
      if (err instanceof GatewayError) {
        console.error("Statement parsing gateway error:", err.code, err.ids);
        if (err.code === "payment_required") {
          return { ok: false, error: "AI credits are exhausted. Try uploading a CSV statement instead." };
        }
        if (err.code === "rate_limited") {
          return { ok: false, error: "Too many uploads right now. Please wait a moment and try again." };
        }
      } else {
        console.error("Statement parsing error:", err);
      }
      return { ok: false, error: "Could not parse that statement. Try a clearer file or CSV export." };
    }
  });