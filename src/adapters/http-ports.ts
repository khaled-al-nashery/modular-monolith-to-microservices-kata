import { PortTimeoutError } from "../modules/orders/checkout.ts";
import type {
  InventoryPort,
  NotificationPort,
  PaymentCaptureResult,
  PaymentGatewayPort,
} from "../modules/orders/ports.ts";

export class HttpInventoryAdapter implements InventoryPort {
  private readonly baseUrl: string;
  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async reserve(orderId: string, sku: string, qty: number): Promise<{ reserved: boolean }> {
    const res = await fetch(`${this.baseUrl}/inventory/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orderId, sku, qty }),
    });
    if (!res.ok) {
      throw new Error(`Inventory HTTP ${res.status}`);
    }
    return (await res.json()) as { reserved: boolean };
  }
}

export class HttpPaymentAdapter implements PaymentGatewayPort {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, timeoutMs: number = 150) {
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
  }

  async capture(
    orderId: string,
    totalCents: number,
    idempotencyKey: string
  ): Promise<PaymentCaptureResult> {
    try {
      const res = await fetch(`${this.baseUrl}/payments`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({ orderId, totalCents }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        return { status: "FAILED" };
      }
      return (await res.json()) as PaymentCaptureResult;
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new PortTimeoutError(`AbortError after ${this.timeoutMs}ms`);
      }
      throw err;
    }
  }
}

export class HttpNotificationAdapter implements NotificationPort {
  readonly retryQueue: string[] = [];
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async sendOrderConfirmation(
    orderId: string
  ): Promise<{ sent: boolean; queuedForRetry: boolean }> {
    try {
      const res = await fetch(`${this.baseUrl}/notifications`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId }),
        signal: AbortSignal.timeout(300),
      });
      if (res.ok) {
        return { sent: true, queuedForRetry: false };
      }
    } catch {
      // Fall through to durable retry queue on transient notification failure
    }
    this.retryQueue.push(orderId);
    return { sent: false, queuedForRetry: true };
  }
}
