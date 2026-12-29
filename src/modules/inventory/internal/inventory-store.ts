import type { InventoryPort } from "../../orders/ports.ts";

export class InMemoryInventoryStore implements InventoryPort {
  private readonly stock = new Map<string, number>();

  constructor(initialStock: Record<string, number> = { "SKU-1": 10_000 }) {
    for (const [sku, qty] of Object.entries(initialStock)) {
      this.stock.set(sku, qty);
    }
  }

  getAvailable(sku: string): number {
    return this.stock.get(sku) ?? 0;
  }

  async reserve(_orderId: string, sku: string, qty: number): Promise<{ reserved: boolean }> {
    const available = this.getAvailable(sku);
    if (available < qty) {
      return { reserved: false };
    }
    this.stock.set(sku, available - qty);
    return { reserved: true };
  }
}
