# modular-monolith-to-microservices-kata

[![CI](https://github.com/khaled-al-nashery/modular-monolith-to-microservices-kata/actions/workflows/ci.yml/badge.svg)](https://github.com/khaled-al-nashery/modular-monolith-to-microservices-kata/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Zero-dependency TypeScript/Node.js 24 kata demonstrating how to build a clean **Modular Monolith** behind explicit Port interfaces and extract services over **HTTP/JSON** (Strangler Fig adapter swap) **without changing a single line of the `Orders` checkout domain**.

Companion repository for two guides on [Alnashiri.dev](https://alnashiri.dev/):
- **[Microservices vs Monolithic: Pros, Cons & Differences](https://alnashiri.dev/posts/microservices-vs-monolithic-architecture/)**
- **[What Are Microservices? A Simple Explanation for Beginners](https://alnashiri.dev/posts/what-are-microservices/)**

---

## Stage 1 → Stage 2 Architecture

```mermaid
flowchart LR
    subgraph Stage1["Stage 1: Modular Monolith (in-process)"]
        O1["Orders.placeOrder()"] --> P1["Ports\n(ports.ts)"]
        P1 --> I1["InventoryStore"]
        P1 --> PAY1["PaymentLedger"]
        P1 --> N1["NotificationSender"]
    end

    subgraph Stage2["Stage 2: Extracted HTTP Microservices"]
        O2["Orders.placeOrder()\n(UNCHANGED)"] --> P2["HTTP Adapters\n(Idempotency-Key + 150ms Timeout)"]
        P2 -->|"HTTP/JSON"| I2["Inventory Service"]
        P2 -->|"HTTP/JSON"| PAY2["Payment Service"]
        P2 -->|"503 -> Retry Queue"| N2["Notification Service"]
    end
```

---

## Verified Execution Output

All checks, tests, the 500-checkout loopback benchmark, and the partial-failure trace ran locally on Node.js `v24.16.0`, and are re-verified on every push by GitHub Actions CI:

![Verified Modular Monolith to Microservices Output](docs/demo-output.png)

> **Why this matters:** Even on `127.0.0.1` loopback with zero TLS or cross-zone hops, moving from in-process calls (`2.69 ms` total for 500 checkouts) to 2 HTTP/JSON hops (`367.32 ms` total) introduces ~136× transport & serialization overhead—plus partial failures (`TIMEOUT`, `503`) that require `Idempotency-Key` protection and graceful degradation.

---

## Quickstart

Requires **Node.js `>= 22.5.0`** (tested on `v24.16.0`). Zero Docker needed.

```bash
npm ci
npm run typecheck
npm run check:boundaries
npm test
npm run demo
```

---

## Project Structure

| Path | Purpose |
| :--- | :--- |
| `src/modules/orders/ports.ts` | Explicit `InventoryPort`, `PaymentGatewayPort`, and `NotificationPort` contracts |
| `src/modules/orders/checkout.ts` | Core `placeOrder()` domain workflow — unchanged across Stage 1 and Stage 2 |
| `src/modules/*/internal/*` | Encapsulated in-process module implementations (including `chargeWithIdempotency`) |
| `src/services/http-servers.ts` | Extracted Inventory, Payment (`delayFirstAttemptMs`), and Notification (`force503`) HTTP services |
| `src/adapters/http-ports.ts` | HTTP adapters with `AbortSignal.timeout`, `Idempotency-Key`, and async notification retry queue |
| `src/check-boundaries.ts` | CI gate blocking any cross-module `internal/` imports |
| `src/benchmark.ts` | 500-checkout sequential loopback benchmark comparing Stage 1 vs. Stage 2 |
| `src/demo.ts` | Runs boundary check, benchmark, and partial-failure `ord_1042` trace |
| `test/kata.test.ts` | 5 deterministic `node:test` assertions |
| `.github/workflows/ci.yml` | GitHub Actions CI running typecheck, boundaries, tests, and demo on Node 24 |

---

## Author & References

- **Author:** [Khaled Al-Nashery](https://alnashiri.dev/about/) · [GitHub](https://github.com/khaled-al-nashery) · [LinkedIn](https://www.linkedin.com/in/khaled-al-nashery/)
- **Articles:** [Microservices vs Monolithic](https://alnashiri.dev/posts/microservices-vs-monolithic-architecture/) · [What Are Microservices?](https://alnashiri.dev/posts/what-are-microservices/)
- **References:** [Martin Fowler — MonolithFirst](https://martinfowler.com/bliki/MonolithFirst.html) · [Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html)
- **License:** [MIT](LICENSE)
