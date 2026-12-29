import http from "node:http";
import type { AddressInfo } from "node:net";
import { InMemoryInventoryStore } from "../modules/inventory/internal/inventory-store.ts";
import { InMemoryPaymentLedger } from "../modules/payments/internal/payment-ledger.ts";

export interface RunningService {
  baseUrl: string;
  close: () => Promise<void>;
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function listen(server: http.Server): Promise<RunningService> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
  });
}

export async function startInventoryHttpService(
  initialStock: Record<string, number> = { "SKU-1": 10_000 }
): Promise<RunningService> {
  const store = new InMemoryInventoryStore(initialStock);
  const server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/inventory/reserve") {
      const body = await readJson(req);
      const result = await store.reserve(
        String(body.orderId),
        String(body.sku),
        Number(body.qty)
      );
      sendJson(res, 200, result);
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  });
  return listen(server);
}

export interface PaymentHttpHandle extends RunningService {
  getLedgerChargeCount: () => number;
}

export async function startPaymentHttpService(
  options: { delayFirstAttemptMs?: number } = {}
): Promise<PaymentHttpHandle> {
  const ledger = new InMemoryPaymentLedger();
  let attemptCount = 0;

  const server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/payments") {
      attemptCount++;
      const body = await readJson(req);
      const idempotencyKey = String(
        req.headers["idempotency-key"] ?? body.idempotencyKey ?? body.orderId
      );
      // Record charge BEFORE replying so a slow reply still reflects a committed ledger write.
      const result = ledger.chargeWithIdempotency(
        idempotencyKey,
        String(body.orderId),
        Number(body.totalCents)
      );

      if (attemptCount === 1 && (options.delayFirstAttemptMs ?? 0) > 0) {
        const timer = setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) {
            sendJson(res, result.statusCode, result.body);
          }
        }, options.delayFirstAttemptMs);
        timer.unref();
        req.once("close", () => clearTimeout(timer));
        return;
      }

      sendJson(res, result.statusCode, result.body);
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  });

  const handle = await listen(server);
  return {
    ...handle,
    getLedgerChargeCount: () => ledger.ledgerChargeCount,
  };
}

export async function startNotificationHttpService(
  options: { force503?: boolean } = {}
): Promise<RunningService> {
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/notifications") {
      if (options.force503) {
        sendJson(res, 503, { error: "smtp_upstream_unavailable" });
        return;
      }
      sendJson(res, 202, { accepted: true });
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  });
  return listen(server);
}
