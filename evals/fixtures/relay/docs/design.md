# relay design

## Storage

Jobs are kept in a JSON file. For the dead-letter queue we will use Redis: a list per queue (`relay:dead:<name>`), so operators can inspect dead jobs with redis-cli.

## Dead-letter queue API

```js
interface DeadLetterStore {
  put(job: Job, error: Error): Promise<void>;
  list(queue: string, opts?: { limit?: number }): Promise<DeadJob[]>;
  requeue(id: string): Promise<boolean>;
}
```

Implement `RedisDeadLetterStore` in `src/dlq/redis.mjs`, then wire it into `drain`.

## Retries

Retry with exponential backoff and full jitter, base 100 ms, capped at 30 s.
