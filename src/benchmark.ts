import { pathToFileURL } from "node:url";
import {
  HttpInventoryAdapter,
  HttpPaymentAdapter,
} from "./adapters/http-ports.ts";
import { InMemoryInventoryStore } from "./modules/inventory/internal/inventory-store.ts";
import { InProcessNotificationSender } from "./modules/notifications/internal/notification-sender.ts";
import { placeOrder } from "./modules/orders/checkout.ts";
import { InMemoryPaymentLedger } from "./modules/payments/internal/payment-ledger.ts";
import {
  startInventoryHttpService,
  startPaymentHttpService,
} from "./services/http-servers.ts";

export interface BenchmarkStats {
  checkouts: number;
  monolith: { totalMs: number; p50Ms: number; p95Ms: number };
  httpMicroservices: { totalMs: number; p50Ms: number; p95Ms: number };
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

export async function runCheckoutBenchmark(
  checkouts: number = 500
): Promise<BenchmarkStats> {
  // Stage 1: In-process Modular Monolith
  const monoPorts = {
    inventoryPort: new InMemoryInventoryStore({ "SKU-1": checkouts + 10 }),
    paymentPort: new InMemoryPaymentLedger(),
    notificationPort: new InProcessNotificationSender(),
  };

  const monoSamples: number[] = [];
  const monoStart = performance.now();
  for (let i = 1; i <= checkouts; i++) {
    const t0 = performance.now();
    await placeOrder(
      {
        orderId: `mono-${i}`,
        sku: "SKU-1",
        qty: 1,
        totalCents: 4900,
        idempotencyKey: `idem-mono-${i}`,
      },
      monoPorts
    );
    monoSamples.push(performance.now() - t0);
  }
  const monoTotalMs = performance.now() - monoStart;
  monoSamples.sort((a, b) => a - b);

  // Stage 2: Extracted HTTP/JSON Microservices (2 hops: Inventory + Payment)
  const invSvc = await startInventoryHttpService({ "SKU-1": checkouts + 10 });
  const paySvc = await startPaymentHttpService();
  const httpPorts = {
    inventoryPort: new HttpInventoryAdapter(invSvc.baseUrl),
    paymentPort: new HttpPaymentAdapter(paySvc.baseUrl, 500),
    notificationPort: new InProcessNotificationSender(),
  };

  const httpSamples: number[] = [];
  const httpStart = performance.now();
  try {
    for (let i = 1; i <= checkouts; i++) {
      const t0 = performance.now();
      await placeOrder(
        {
          orderId: `ms-${i}`,
          sku: "SKU-1",
          qty: 1,
          totalCents: 4900,
          idempotencyKey: `idem-ms-${i}`,
        },
        httpPorts
      );
      httpSamples.push(performance.now() - t0);
    }
  } finally {
    await Promise.all([invSvc.close(), paySvc.close()]);
  }
  const httpTotalMs = performance.now() - httpStart;
  httpSamples.sort((a, b) => a - b);

  return {
    checkouts,
    monolith: {
      totalMs: monoTotalMs,
      p50Ms: percentile(monoSamples, 50),
      p95Ms: percentile(monoSamples, 95),
    },
    httpMicroservices: {
      totalMs: httpTotalMs,
      p50Ms: percentile(httpSamples, 50),
      p95Ms: percentile(httpSamples, 95),
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stats = await runCheckoutBenchmark(500);
  console.log(`Node ${process.version} | ${stats.checkouts} checkouts (127.0.0.1 loopback)`);
  console.log(
    `  In-process Modular Monolith      : total=${stats.monolith.totalMs.toFixed(2)}ms | p50=${stats.monolith.p50Ms.toFixed(4)}ms | p95=${stats.monolith.p95Ms.toFixed(4)}ms`
  );
  console.log(
    `  HTTP/JSON Microservices (2 hops) : total=${stats.httpMicroservices.totalMs.toFixed(2)}ms | p50=${stats.httpMicroservices.p50Ms.toFixed(4)}ms | p95=${stats.httpMicroservices.p95Ms.toFixed(4)}ms`
  );
}
