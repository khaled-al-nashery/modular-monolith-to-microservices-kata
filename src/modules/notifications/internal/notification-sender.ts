import type { NotificationPort } from "../../orders/ports.ts";

export class InProcessNotificationSender implements NotificationPort {
  readonly sentOrderIds: string[] = [];

  async sendOrderConfirmation(
    orderId: string
  ): Promise<{ sent: boolean; queuedForRetry: boolean }> {
    this.sentOrderIds.push(orderId);
    return { sent: true, queuedForRetry: false };
  }
}
