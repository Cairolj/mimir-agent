/**
 * RateLimiter - Token bucket rate limiter for LLM calls, web searches, and task starts.
 *
 * Provides protection against abuse and quota enforcement.
 * Configurable via environment variables.
 */

export interface RateLimitConfig {
  maxCalls: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfter?: number;
}

export interface RateLimitStatus {
  llm: { maxPerHour: number; remaining: number; resetAt: number };
  search: { maxPerHour: number; remaining: number; resetAt: number };
  tasks: { maxPerHour: number; remaining: number; resetAt: number };
}

class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(private maxCalls: number, private windowMs: number) {
    this.tokens = maxCalls;
    this.lastRefill = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const refillAmount = (elapsed / this.windowMs) * this.maxCalls;
    this.tokens = Math.min(this.maxCalls, this.tokens + refillAmount);
    this.lastRefill = now;
  }

  consume(tokens = 1): RateLimitResult {
    this.refill();

    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      const remaining = Math.floor(this.tokens);
      const resetAt = this.lastRefill + this.windowMs;
      return { allowed: true, remaining, resetAt };
    }

    // Not enough tokens - calculate retry after
    const needed = tokens - this.tokens;
    const retryAfter = Math.ceil((needed / this.maxCalls) * this.windowMs);
    const resetAt = this.lastRefill + this.windowMs;
    return { allowed: false, remaining: 0, resetAt, retryAfter };
  }

  getStatus(): { remaining: number; resetAt: number } {
    this.refill();
    return {
      remaining: Math.floor(this.tokens),
      resetAt: this.lastRefill + this.windowMs,
    };
  }
}

export class RateLimiter {
  private buckets = new Map<string, TokenBucket>();

  private getBucket(key: string, config: RateLimitConfig): TokenBucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new TokenBucket(config.maxCalls, config.windowMs);
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  /**
   * Check if a request is allowed under the given rate limit.
   */
  isAllowed(key: string, config: RateLimitConfig): RateLimitResult {
    const bucket = this.getBucket(key, config);
    return bucket.consume(1);
  }

  /**
   * Get status for a rate limit key without consuming.
   */
  getStatus(key: string, config: RateLimitConfig): { remaining: number; resetAt: number } {
    const bucket = this.getBucket(key, config);
    return bucket.getStatus();
  }

  /**
   * Reset a rate limit bucket.
   */
  reset(key: string): void {
    this.buckets.delete(key);
  }
}

/**
 * Default rate limits (per hour).
 */
export const DEFAULT_RATE_LIMITS: Record<string, RateLimitConfig> = {
  llm: { maxCalls: 100, windowMs: 60 * 60 * 1000 },      // 100 LLM calls/hour
  search: { maxCalls: 20, windowMs: 60 * 60 * 1000 },     // 20 web searches/hour
  tasks: { maxCalls: 50, windowMs: 60 * 60 * 1000 },      // 50 task starts/hour
};

/**
 * Get rate limit config from environment variables or defaults.
 */
export function getRateLimitConfig(type: 'llm' | 'search' | 'tasks'): RateLimitConfig {
  const envKey = `MIMIR_RATE_LIMIT_${type.toUpperCase()}`;
  const envVal = process.env[envKey];

  if (envVal) {
    const maxCalls = parseInt(envVal, 10);
    if (!isNaN(maxCalls) && maxCalls > 0) {
      return { maxCalls, windowMs: 60 * 60 * 1000 };
    }
  }

  return DEFAULT_RATE_LIMITS[type];
}

/**
 * Get combined status for all rate limit types.
 */
export function getAllRateLimitStatus(limiter: RateLimiter): RateLimitStatus {
  const llm = limiter.getStatus('llm', getRateLimitConfig('llm'));
  const search = limiter.getStatus('search', getRateLimitConfig('search'));
  const tasks = limiter.getStatus('tasks', getRateLimitConfig('tasks'));

  return {
    llm: {
      maxPerHour: getRateLimitConfig('llm').maxCalls,
      remaining: llm.remaining,
      resetAt: llm.resetAt,
    },
    search: {
      maxPerHour: getRateLimitConfig('search').maxCalls,
      remaining: search.remaining,
      resetAt: search.resetAt,
    },
    tasks: {
      maxPerHour: getRateLimitConfig('tasks').maxCalls,
      remaining: tasks.remaining,
      resetAt: tasks.resetAt,
    },
  };
}
