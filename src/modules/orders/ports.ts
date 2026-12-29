export interface InventoryPort {
  reserve(
    orderId: string,
    sku: string,
    qty: number
  ): Promise<{ reserved: boolean }>;
}

export interface PaymentCaptureResult {
  status: "CAPTURED" | "FAILED";
  chargeId?: string;
  replayed?: boolean;
}

export interface PaymentGatewayPort {
  capture(
    orderId: string,
    totalCents: number,
    idempotencyKey: string
  ): Promise<PaymentCaptureResult>;
}

export interface NotificationPort {
  sendOrderConfirmation(
    orderId: string
  ): Promise<{ sent: boolean; queuedForRetry: boolean }>;
}
