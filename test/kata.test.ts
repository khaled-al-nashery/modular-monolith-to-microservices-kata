import assert from "node:assert/strict";
import test from "node:test";
import {
  HttpInventoryAdapter,
  HttpNotificationAdapter,
  HttpPaymentAdapter,
} from "../src/adapters/http-ports.ts";
import { runCheckoutBenchmark } from "../src/benchmark.ts";
import { checkModuleBoundaries } from "../src/check-boundaries.ts";
import { InMemoryInventoryStore } from "../src/modules/inventory/internal/inventory-store.ts";
import { InProcessNotificationSender } from "../src/modules/notifications/internal/notification-sender.ts";
import { placeOrder } from "../src/modules/orders/checkout.ts";
import { InMemoryPaymentLedger } from "../src/modules/payments/internal/payment-ledger.ts";
import {
  startInventoryHttpService,
  startNotificationHttpService,
  startPaymentHttpService,
} from "../src/services/http-servers.ts";

test("module boundaries pass with zero cross-module internal imports", () => {
  const result = checkModuleBoundaries();
  assert.ok(result.scannedFiles >= 4);
  assert.equal(result.violations.length, 0);
});

test("exact same placeOrder() behaves identically in-process and over HTTP", async () => {
  const monoOutcome = await placeOrder(
    {
      orderId: "ord-mono-1",
      sku: "SKU-1",
      qty: 1,
      totalCents: 2500,
      idempotencyKey: "idem-mono-1",
    },
    {
      inventoryPort: new InMemoryInventoryStore({ "SKU-1": 5 }),
      paymentPort: new InMemoryPaymentLedger(),
      notificationPort: new InProcessNotificationSender(),
    }
  );

  const invSvc = await startInventoryHttpService({ "SKU-1": 5 });
  const paySvc = await startPaymentHttpService();
  const notifSvc = await startNotificationHttpService({ force503: false });
  try {
    const httpOutcome = await placeOrder(
      {
        orderId: "ord-http-1",
        sku: "SKU-1",
        qty: 1,
        totalCents: 2500,
        idempotencyKey: "idem-http-1",
      },
      {
        inventoryPort: new HttpInventoryAdapter(invSvc.baseUrl),
        paymentPort: new HttpPaymentAdapter(paySvc.baseUrl, 500),
        notificationPort: new HttpNotificationAdapter(notifSvc.baseUrl),
      }
    );
    assert.equal(monoOutcome.status, "CONFIRMED");
    assert.equal(httpOutcome.status, "CONFIRMED");
    assert.equal(monoOutcome.paymentReplayed, httpOutcome.paymentReplayed);
    assert.equal(monoOutcome.notificationSent, httpOutcome.notificationSent);
  } finally {
    await Promise.all([invSvc.close(), paySvc.close(), notifSvc.close()]);
  }
});

test("Idempotency-Key prevents double charge after 150ms client timeout", async () => {
  const invSvc = await startInventoryHttpService({ "SKU-1": 5 });
  const paySvc = await startPaymentHttpService({ delayFirstAttemptMs: 220 });
  const notifSvc = await startNotificationHttpService({ force503: false });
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
        notificationPort: new HttpNotificationAdapter(notifSvc.baseUrl),
      },
      { maxPaymentAttempts: 2, recordTrace: true }
    );
    assert.equal(outcome.status, "CONFIRMED");
    assert.equal(outcome.paymentAttempts, 2);
    assert.equal(outcome.paymentReplayed, true);
    assert.equal(paySvc.getLedgerChargeCount(), 1);
  } finally {
    await Promise.all([invSvc.close(), paySvc.close(), notifSvc.close()]);
  }
});

test("Notification Service 503 outage degrades to retry queue without failing checkout", async () => {
  const invSvc = await startInventoryHttpService({ "SKU-1": 5 });
  const paySvc = await startPaymentHttpService();
  const notifSvc = await startNotificationHttpService({ force503: true });
  const notifAdapter = new HttpNotificationAdapter(notifSvc.baseUrl);
  try {
    const outcome = await placeOrder(
      {
        orderId: "ord_notif_down",
        sku: "SKU-1",
        qty: 1,
        totalCents: 3000,
        idempotencyKey: "idem-notif-down",
      },
      {
        inventoryPort: new HttpInventoryAdapter(invSvc.baseUrl),
        paymentPort: new HttpPaymentAdapter(paySvc.baseUrl, 500),
        notificationPort: notifAdapter,
      }
    );
    assert.equal(outcome.status, "CONFIRMED");
    assert.equal(outcome.notificationSent, false);
    assert.equal(outcome.notificationQueuedForRetry, true);
    assert.deepEqual(notifAdapter.retryQueue, ["ord_notif_down"]);
  } finally {
    await Promise.all([invSvc.close(), paySvc.close(), notifSvc.close()]);
  }
});

test("in-process modular monolith has strictly lower p50 latency than HTTP/JSON microservices", async () => {
  const stats = await runCheckoutBenchmark(100);
  assert.ok(stats.monolith.p50Ms < stats.httpMicroservices.p50Ms);
});
