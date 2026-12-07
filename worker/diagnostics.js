function noStore(headers = {}) {
  return { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", ...headers };
}

function clientIpVersion(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "";
  if (ip.includes(":")) return "IPv6";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return "IPv4";
  return "Unknown";
}

export function handleNetworkInfo(request) {
  const cf = request.cf || {};
  const edgeRtt = Number.isFinite(cf.clientQuicRtt)
    ? cf.clientQuicRtt
    : Number.isFinite(cf.clientTcpRtt) ? cf.clientTcpRtt : null;
  return Response.json({
    routeIpVersion: clientIpVersion(request),
    cloudflareRttMs: edgeRtt,
    protocol: cf.httpProtocol || null,
    connectionOrganization: cf.asOrganization || null,
  }, { headers: noStore({ "X-Content-Type-Options": "nosniff" }) });
}

export function handlePing(request) {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  }
  return new Response(null, { status: 204, headers: noStore() });
}

async function consumeLimitedBody(request, maximumBytes) {
  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return null;
  if (!request.body) return 0;
  const reader = request.body.getReader();
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return total;
    total += value.byteLength;
    if (total > maximumBytes) {
      await reader.cancel();
      return null;
    }
  }
}

export async function handleSpeedTest(request, url) {
  if (url.pathname === "/api/speed/download") {
    if (request.method !== "GET") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
    }
    const chunk = 256 * 1024;
    const requestedBytes = Number(url.searchParams.get("bytes") || 2 * 1024 * 1024);
    const totalBytes = Number.isFinite(requestedBytes)
      ? Math.max(256 * 1024, Math.min(2 * 1024 * 1024, Math.floor(requestedBytes)))
      : 2 * 1024 * 1024;
    const content = new Uint8Array(chunk);
    let remaining = totalBytes;
    const stream = new ReadableStream({
      pull(controller) {
        if (remaining < 0) return;
        if (remaining === 0) {
          controller.close();
          remaining = -1;
          return;
        }
        const nextBytes = Math.min(chunk, remaining);
        controller.enqueue(content.subarray(0, nextBytes));
        remaining -= nextBytes;
      },
      cancel() {},
    });
    return new Response(stream, {
      headers: noStore({
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "X-Speed-Test-Chunk-Bytes": String(chunk),
      }),
    });
  }

  if (url.pathname === "/api/speed/upload") {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    }
    const bytes = await consumeLimitedBody(request, 1024 * 1024);
    if (bytes === null) return new Response("Upload test payload exceeds 1 MiB", { status: 413, headers: noStore() });
    return Response.json({ bytesReceived: bytes }, { headers: noStore({ "X-Content-Type-Options": "nosniff" }) });
  }

  return new Response("Not found", { status: 404 });
}
