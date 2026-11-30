-- The migrations before this one set lock_timeout for their session. The two after it build their indexes
-- CONCURRENTLY, which waits for every transaction older than it (an import's included): bounded by 5 s it would stop
-- and leave an invalid index that the next start could not build again. So the session's default comes back first.
RESET lock_timeout;
