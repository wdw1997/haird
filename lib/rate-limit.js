import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'

const memoryStore = new Map()
const redisLimiters = new Map()
let redisClient = null

function hasRedisEnv() {
  return !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
}

// One limiter per (max, window) pair. The old version built a single 10/min
// limiter and silently ignored the max/windowMs passed by callers.
function getRedisLimiter(max, windowMs) {
  if (!hasRedisEnv()) return null
  const id = `${max}:${windowMs}`
  let limiter = redisLimiters.get(id)
  if (!limiter) {
    redisClient = redisClient || Redis.fromEnv()
    limiter = new Ratelimit({
      redis: redisClient,
      limiter: Ratelimit.slidingWindow(max, `${Math.ceil(windowMs / 1000)} s`),
      prefix: `haird:rl:${id}`,
    })
    redisLimiters.set(id, limiter)
  }
  return limiter
}

export function getClientIp(req) {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) return xff.split(',')[0].trim()
  return req.headers.get('x-real-ip') || 'unknown'
}

function memoryLimit({ key, max, windowMs }) {
  const now = Date.now()
  const existing = memoryStore.get(key)
  if (!existing || now > existing.resetAt) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfterSec: 0 }
  }
  if (existing.count >= max) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) }
  }
  existing.count += 1
  return { allowed: true, retryAfterSec: 0 }
}

export async function checkRateLimit({ key, max = 10, windowMs = 60_000 }) {
  const limiter = getRedisLimiter(max, windowMs)
  if (limiter) {
    try {
      const { success, reset } = await limiter.limit(key)
      return {
        allowed: success,
        retryAfterSec: success ? 0 : Math.max(1, Math.ceil((reset - Date.now()) / 1000)),
      }
    } catch (err) {
      // Redis outage: fall back to the per-instance limiter instead of failing open.
      console.error('Rate limiter (Redis) failed, using in-memory fallback:', err)
    }
  }
  return memoryLimit({ key, max, windowMs })
}
