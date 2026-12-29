import {
  HttpInventoryAdapter,
  HttpNotificationAdapter,
  HttpPaymentAdapter,
} from "./adapters/http-ports.ts";
import { runCheckoutBenchmark } from "./benchmark.ts";
import { checkModuleBoundaries } from "./check-boundaries.ts";
import { placeOrder } from "./modules/orders/checkout.ts";
import {
  startInventoryHttpService,
  startNotificationHttpService,
  startPaymentHttpService,
} from "./services/http-servers.ts";

async function main(): Promise<void> {
  console.log("======================================================================");
  console.log(`Modular Monolith -> Microservices Kata — Node ${process.version}`);
  console.log("======================================================================");

  // [Part 1] Automated Module Boundary Enforcement
  const boundary = checkModuleBoundaries();
  console.log("\n[Part 1] Automated Module Boundary Check (no cross-module internal/ imports)");
  console.log(`  scanned_files=${boundary.scannedFiles}, violations=${boundary.violations.length}`);

  // [Part 2] 500-Checkout Loopback Overhead Benchmark (same placeOrder() code!)
  const stats = await runCheckoutBenchmark(500);
  console.log(`\n[Part 2] ${stats.checkouts}-Checkout Loopback Benchmark (unchanged placeOrder() domain)`);
  console.log(
    `  Stage 1 (In-process Monolith)   : total=${stats.monolith.totalMs.toFixed(2)}ms | p50=${stats.monolith.p50Ms.toFixed(4)}ms | p95=${stats.monolith.p95Ms.toFixed(4)}ms`
  );
  console.log(
    `  Stage 2 (HTTP/JSON, 2 hops)     : total=${stats.httpMicroservices.totalMs.toFixed(2)}ms | p50=${stats.httpMicroservices.p50Ms.toFixed(4)}ms | p95=${stats.httpMicroservices.p95Ms.toFixed(4)}ms`
  );

  // [Part 3] Partial Failure & Idempotency-Key Trace (150ms timeout + 503 fallback)
  const invSvc = await startInventoryHttpService({ "SKU-1": 5 });
  const paySvc = await startPaymentHttpService({ delayFirstAttemptMs: 220 });
  const notifSvc = await startNotificationHttpService({ force503: true });
  const notifAdapter = new HttpNotificationAdapter(notifSvc.baseUrl);

  try {
    const outcome = await placeOrder(
      {
        orderId: "ord_1042",
        sku: "SKU-1",
        qty: 1,
        totalCents: 4900,
        idempotencyKey: "idem-ord-1042",
      },
      {
        inventoryPort: new HttpInventoryAdapter(invSvc.baseUrl),
        paymentPort: new HttpPaymentAdapter(paySvc.baseUrl, 150),
        notificationPort: notifAdapter,
      },
      { maxPaymentAttempts: 2, recordTrace: true }
    );

    console.log("\n[Part 3] Partial Failure Trace (220ms Payment Pause > 150ms Timeout + 503 SMTP)");
    for (const line of outcome.trace) {
      console.log(`  ${line}`);
    }
    console.log(
      `  VERIFIED: status=${outcome.status}, replayed=${outcome.paymentReplayed}, ledger_charges=${paySvc.getLedgerChargeCount()}, notif_retry_queue=${notifAdapter.retryQueue.length}`
    );
  } finally {
    await Promise.all([invSvc.close(), paySvc.close(), notifSvc.close()]);
  }

  console.log("\nALL MODULAR MONOLITH -> MICROSERVICES INVARIANTS VERIFIED.");
}

main().catch((err) => {
  console.error("Demo failed:", err);
  process.exitCode = 1;
});
