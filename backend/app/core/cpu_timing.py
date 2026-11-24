"""The CPU time of each request, as a Server-Timing header and one log line.

Vercel bills Active CPU and its Hobby plan keeps only 30 minutes of function metrics, so this is how we see which
routes cost CPU. It measures the whole process (handlers run in a thread pool), so requests that overlap share their
CPU between them; on a quiet instance or a local benchmark the number is the request's own.
"""

import logging
import sys
import time

logger = logging.getLogger("synapsed.cpu")
if not logger.handlers:  # uvicorn configures only its own loggers; print these to stdout, where Vercel collects them
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


def _ms(seconds: float) -> float:
    return round(seconds * 1000, 1)


class CpuTiming:
    """ASGI middleware: adds `Server-Timing: cpu;dur=<ms>, total;dur=<ms>` and logs `cpu <method> <route> <status> ...`.

    The header can only hold the CPU spent before the response starts; for a streamed response the log line, written
    when the stream ends, has the full amount.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        cpu0, wall0 = time.process_time(), time.perf_counter()
        status = 500

        async def timed_send(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                timing = f"cpu;dur={_ms(time.process_time() - cpu0)}, total;dur={_ms(time.perf_counter() - wall0)}"
                message.setdefault("headers", [])
                message["headers"] = [*message["headers"], (b"server-timing", timing.encode())]
            await send(message)

        try:
            await self.app(scope, receive, timed_send)
        finally:
            route = getattr(scope.get("route"), "path", None) or scope["path"]
            logger.info("cpu %s %s %s cpu_ms=%s wall_ms=%s", scope["method"], route, status,
                        _ms(time.process_time() - cpu0), _ms(time.perf_counter() - wall0))
