import type { PaymentCaptureResult, PaymentGatewayPort } from "../../orders/ports.ts";

export interface LedgerEntry {
  chargeId: string;
  orderId: string;
  totalCents: number;
  status: "CAPTURED";
}

export class InMemoryPaymentLedger implements PaymentGatewayPort {
  private readonly idempotencyStore = new Map<string, LedgerEntry>();
  private readonly charges: LedgerEntry[] = [];

  get ledgerChargeCount(): number {
    return this.charges.length;
  }

  chargeWithIdempotency(
    idempotencyKey: string,
    orderId: string,
    totalCents: number
  ): { statusCode: 200 | 201; body: PaymentCaptureResult } {
    const existing = this.idempotencyStore.get(idempotencyKey);
    if (existing) {
      return {
        statusCode: 200,
        body: {
          status: existing.status,
          chargeId: existing.chargeId,
          replayed: true,
        },
      };
    }

    const record: LedgerEntry = {
      chargeId: `chg_${1040 + this.charges.length + 1}`,
      orderId,
      totalCents,
      status: "CAPTURED",
    };
    this.charges.push(record);
    this.idempotencyStore.set(idempotencyKey, record);
    return {
      statusCode: 201,
      body: {
        status: record.status,
        chargeId: record.chargeId,
        replayed: false,
      },
    };
  }

  async capture(
    orderId: string,
    totalCents: number,
    idempotencyKey: string
  ): Promise<PaymentCaptureResult> {
    return this.chargeWithIdempotency(idempotencyKey, orderId, totalCents).body;
  }
}
