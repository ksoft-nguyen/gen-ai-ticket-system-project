import asyncio
import json
from collections.abc import Awaitable, Callable


async def start_health_server(check: Callable[[], Awaitable[None]]) -> asyncio.Server:
    async def respond(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request = await asyncio.wait_for(reader.read(2048), timeout=3)
            status = 200
            if b"GET /health/ready " in request:
                try:
                    await asyncio.wait_for(check(), timeout=3)
                except Exception:
                    status = 503
            elif b"GET /health/live " not in request:
                status = 404
            body = json.dumps({"status": "ok" if status == 200 else "unavailable"}).encode()
            writer.write(
                f"HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\n"
                f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
                + body
            )
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    return await asyncio.start_server(respond, "0.0.0.0", 8000)
