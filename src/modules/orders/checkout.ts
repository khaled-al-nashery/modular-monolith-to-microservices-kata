import type {
  InventoryPort,
  NotificationPort,
  PaymentGatewayPort,
} from "./ports.ts";

export interface CheckoutInput {
  orderId: string;
  sku: string;
  qty: number;
  totalCents: number;
  idempotencyKey: string;
}

export interface CheckoutPorts {
  inventoryPort: InventoryPort;
  paymentPort: PaymentGatewayPort;
  notificationPort: NotificationPort;
}

export interface CheckoutOutcome {
  orderId: string;
  status: "CONFIRMED" | "REJECTED";
  chargeId?: string;
  paymentReplayed: boolean;
  paymentAttempts: number;
  notificationSent: boolean;
  notificationQueuedForRetry: boolean;
  trace: string[];
}

export class PortTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortTimeoutError";
  }
}

/**
 * Core Orders domain workflow.
 * Imports ONLY `./ports.ts` — never touches Inventory, Payments, or Notification internals.
 * Runs UNCHANGED in Stage 1 (in-process Modular Monolith) and Stage 2 (HTTP Microservices).
 */
export async function placeOrder(
  input: CheckoutInput,
  ports: CheckoutPorts,
  options: { maxPaymentAttempts?: number; recordTrace?: boolean } = {}
): Promise<CheckoutOutcome> {
  const maxPaymentAttempts = options.maxPaymentAttempts ?? 2;
  const recordTrace = options.recordTrace ?? false;
  const startMs = performance.now();
  const trace: string[] = [];
  const log = (msg: string): void => {
    if (recordTrace) {
      const elapsed = Math.round(performance.now() - startMs);
      trace.push(`[${String(elapsed).padStart(3, " ")}ms] ${msg}`);
    }
  };

  log(`order=${input.orderId} state=PENDING_PAYMENT`);

  const inv = await ports.inventoryPort.reserve(input.orderId, input.sku, input.qty);
  if (!inv.reserved) {
    log(`order=${input.orderId} inventory_rejected`);
    return {
      orderId: input.orderId,
      status: "REJECTED",
      paymentReplayed: false,
      paymentAttempts: 0,
      notificationSent: false,
      notificationQueuedForRetry: false,
      trace,
    };
  }

  let paymentResult = null;
  let attempts = 0;

  while (attempts < maxPaymentAttempts && !paymentResult) {
    attempts++;
    try {
      const res = await ports.paymentPort.capture(
        input.orderId,
        input.totalCents,
        input.idempotencyKey
      );
      paymentResult = res;
      if (attempts > 1) {
        log(
          `RETRY POST /payments key=${input.idempotencyKey} -> 200 OK chargeId=${res.chargeId} replayed=${Boolean(res.replayed)}`
        );
      }
    } catch (err) {
      if (!(err instanceof PortTimeoutError) || attempts >= maxPaymentAttempts) {
        throw err;
      }
      log(
        `POST /payments key=${input.idempotencyKey} -> TIMEOUT (${err.message})`
      );
    }
  }

  if (!paymentResult || paymentResult.status !== "CAPTURED") {
    return {
      orderId: input.orderId,
      status: "REJECTED",
      paymentReplayed: false,
      paymentAttempts: attempts,
      notificationSent: false,
      notificationQueuedForRetry: false,
      trace,
    };
  }

  const notif = await ports.notificationPort.sendOrderConfirmation(input.orderId);
  if (!notif.sent && notif.queuedForRetry) {
    log(`POST /notifications -> 503 (SMTP upstream unavailable) -> queued_for_retry=true`);
  }

  log(`order=${input.orderId} final_state=CONFIRMED`);

  return {
    orderId: input.orderId,
    status: "CONFIRMED",
    chargeId: paymentResult.chargeId,
    paymentReplayed: Boolean(paymentResult.replayed),
    paymentAttempts: attempts,
    notificationSent: notif.sent,
    notificationQueuedForRetry: notif.queuedForRetry,
    trace,
  };
}
