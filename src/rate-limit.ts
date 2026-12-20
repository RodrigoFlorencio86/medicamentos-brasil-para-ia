const WINDOW_MS = 60_000;

/**
 * Limite por minuto, em memória. O teto por cliente é folgado de propósito:
 * o Claude chama de poucos IPs, então muitas pessoas chegam pelo mesmo endereço.
 */
export class RateLimiter {
  private windowStart = 0;
  private total = 0;
  private readonly counts = new Map<string, number>();

  constructor(private readonly perClient: number, private readonly overall: number) {}

  /** Devolve 0 se a requisição pode passar, ou em quantos segundos tentar de novo. */
  check(client: string, now = Date.now()): number {
    if (now - this.windowStart >= WINDOW_MS) {
      this.windowStart = now;
      this.total = 0;
      this.counts.clear();
    }
    const used = this.counts.get(client) ?? 0;
    if (used >= this.perClient || this.total >= this.overall) {
      return Math.ceil((this.windowStart + WINDOW_MS - now) / 1000);
    }
    // Só conta o que passou, então o mapa nunca tem mais entradas que o teto geral.
    this.counts.set(client, used + 1);
    this.total++;
    return 0;
  }
}
