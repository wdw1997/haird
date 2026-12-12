import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'

const memoryStore = new Map()
let redisLimiter = null

function getRedisLimiter() {
  if (redisLimiter !== null) return redisLimiter
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    const redis = Redis.fromEnv()
    redisLimiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(10, '1 m'),
      prefix: 'haird:rl',
    })
    return redisLimiter
  }
  redisLimiter = false
  return false
}

export function getClientIp(req) {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) return xff.split(',')[0].trim()
  return req.headers.get('x-real-ip') || 'unknown'
}

export async function checkRateLimit({ key, max = 10, windowMs = 60_000 }) {
  const limiter = getRedisLimiter()
  if (limiter) {
    const { success, reset } = await limiter.limit(key)
    return {
      allowed: success,
      retryAfterSec: success ? 0 : Math.max(1, Math.ceil((reset - Date.now()) / 1000)),
    }
  }

  const now = Date.now()
  const existing = memoryStore.get(key)
  if (!existing || now > existing.resetAt) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfterSec: 0 }
  }
  if (existing.count >= max) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    }
  }
  existing.count += 1
  return { allowed: true, retryAfterSec: 0 }
}
