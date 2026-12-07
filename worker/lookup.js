const DNS_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const IPWHO_IS_ENDPOINT = "https://ipwho.is";
const IPWHO_ORG_ENDPOINT = "https://api.ipwho.org/ip";
const FREE_IP_API_ENDPOINT = "https://free.freeipapi.com/api/v1/json";

export class LookupError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "LookupError";
    this.status = status;
  }
}

function parseIpv4(value) {
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return null;
  const octets = parts.map(Number);
  return octets.every((part) => part >= 0 && part <= 255) ? octets : null;
}

function isPrivateIpv4(octets) {
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113);
}

function normalizeIp(value) {
  const input = value.trim().replace(/^\[|\]$/g, "");
  const ipv4 = parseIpv4(input);
  if (ipv4) {
    if (isPrivateIpv4(ipv4)) throw new LookupError("Private or reserved IP addresses cannot be looked up.");
    return { ip: input, version: "IPv4" };
  }
  if (input.includes(":") && /^[0-9a-fA-F:.]+$/.test(input)) {
    let validIpv6 = false;
    try { validIpv6 = new URL(`http://[${input}]/`).hostname.includes(":"); } catch { /* Invalid IPv6 literal. */ }
    if (!validIpv6) return null;
    const lower = input.toLowerCase();
    const mappedPrivateIpv4 = lower.match(/::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    const mappedOctets = mappedPrivateIpv4 ? parseIpv4(mappedPrivateIpv4[1]) : null;
    if (lower === "::" || lower === "::1" || /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith("2001:db8:") || (mappedOctets && isPrivateIpv4(mappedOctets))) {
      throw new LookupError("Private, local, or documentation IPv6 addresses cannot be looked up.");
    }
    return { ip: lower, version: "IPv6" };
  }
  return null;
}

export function normalizeDomainInput(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 255) throw new LookupError("Enter an IP address or domain name.");
  const ip = normalizeIp(raw);
  if (ip) return { kind: "ip", ...ip };

  let hostname;
  try {
    const parsed = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("unsupported URL");
    }
    hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    throw new LookupError("Enter a valid public IP address or domain name.");
  }
  if (!hostname || hostname.length > 253 || hostname === "localhost" || hostname.endsWith(".local")) {
    throw new LookupError("Local and private hostnames cannot be looked up.");
  }
  const labels = hostname.split(".");
  if (labels.length < 2 || labels.some((label) =>
    label.length > 63 || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label))) {
    throw new LookupError("Enter a valid public domain name.");
  }
  return { kind: "domain", domain: hostname };
}

async function dnsQuery(domain, type) {
  const url = new URL(DNS_ENDPOINT);
  url.searchParams.set("name", domain);
  url.searchParams.set("type", type);
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    throw new LookupError("Cloudflare DNS lookup is temporarily unavailable.", 502);
  }
  if (!response.ok) throw new LookupError("Cloudflare DNS lookup failed.", 502);
  const payload = await response.json();
  const answerTypes = { 1: "A", 28: "AAAA", 5: "CNAME", 15: "MX", 2: "NS" };
  const answers = (payload.Answer || []).map((answer) => ({
    name: answer.name,
    type: answerTypes[answer.type] || String(answer.type),
    value: answer.data,
    ttl: answer.TTL,
  }));
  return { status: payload.Status, answers };
}

function numberOrNull(value) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeGeolocation(payload, fallbackIp, source) {
  const value = payload?.data || payload || {};
  const connection = value.connection || {};
  const timezone = value.timezone || value.time_zone || {};
  const security = value.security || {};
  const accuracy = value.accuracy_radius ?? value.accuracyRadiusKm ?? value.location?.accuracy_radius;
  const vpn = security.vpn ?? security.isVpn ?? security.is_vpn;
  const proxy = security.proxy ?? security.isProxy ?? security.is_proxy ?? value.isProxy;
  const tor = security.tor ?? security.isTor ?? security.is_tor;
  const hosting = security.hosting ?? security.isHosting ?? security.is_hosting;
  return {
    ip: value.ip || fallbackIp,
    version: value.type || (value.ipVersion ? `IPv${value.ipVersion}` : fallbackIp.includes(":") ? "IPv6" : "IPv4"),
    continent: value.continent || value.continent_name || null,
    continentCode: value.continent_code || null,
    country: value.country || value.countryName || null,
    countryCode: value.country_code || value.countryCode || null,
    region: value.region || value.region_name || value.regionName || null,
    regionCode: value.region_code || value.regionCode || null,
    city: value.city || value.cityName || null,
    latitude: numberOrNull(value.latitude ?? value.location?.latitude),
    longitude: numberOrNull(value.longitude ?? value.location?.longitude),
    accuracyRadiusKm: numberOrNull(accuracy),
    postal: value.postal || value.postal_code || value.zipCode || null,
    flag: value.flag?.emoji || value.flag || null,
    timezone: typeof timezone === "string" ? timezone : timezone.id || timezone.time_zone || timezone.name || null,
    asn: connection.asn ?? connection.asn_number ?? value.asn ?? null,
    organization: connection.org || connection.organization || value.asOrganization || value.asnOrganization || null,
    isp: connection.isp || value.isp || null,
    networkDomain: connection.domain || value.domain || null,
    connectionType: connection.type || connection.connection_type || value.connection_type || null,
    security: {
      vpn: typeof vpn === "boolean" ? vpn : null,
      proxy: typeof proxy === "boolean" ? proxy : null,
      tor: typeof tor === "boolean" ? tor : null,
      hosting: typeof hosting === "boolean" ? hosting : null,
      anonymous: typeof security.anonymous === "boolean" ? security.anonymous : null,
      threat: security.isThreat ?? security.threat ?? null,
    },
    source,
  };
}

export async function lookupIpRecord(ip, env = {}) {
  let payload = null;
  let source = "FreeIPAPI";
  let lastError = null;
  const providers = [
    ...(env.IPWHO_API_KEY ? [{
      url: `${IPWHO_ORG_ENDPOINT}/${encodeURIComponent(ip)}`,
      options: { headers: { Authorization: `Bearer ${env.IPWHO_API_KEY}`, Accept: "application/json" } },
      source: "IPWho security API",
    }] : []),
    {
      url: `${FREE_IP_API_ENDPOINT}/${encodeURIComponent(ip)}`,
      options: {},
      source: "FreeIPAPI",
    },
    {
      url: (() => {
        const endpoint = new URL(`${IPWHO_IS_ENDPOINT}/${encodeURIComponent(ip)}`);
        endpoint.searchParams.set("fields", "success,message,ip,type,continent,continent_code,country,country_code,region,region_code,city,latitude,longitude,postal,flag.emoji,connection,timezone,security");
        return endpoint;
      })(),
      options: {},
      source: "IPWho geolocation fallback",
    },
  ];

  for (const provider of providers) {
    try {
      const response = await fetch(provider.url, { ...provider.options, signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}.`);
      const candidate = await response.json();
      if (candidate?.success === false) throw new Error(candidate.message || "The IP could not be located.");
      const candidateGeo = normalizeGeolocation(candidate, ip, provider.source);
      if (candidateGeo.latitude === null && candidateGeo.longitude === null && !candidateGeo.country) {
        throw new Error("The provider returned no location data.");
      }
      payload = candidate;
      source = provider.source;
      break;
    } catch (error) { lastError = error; }
  }
  if (!payload) throw new LookupError(lastError?.message || "IP geolocation provider is temporarily unavailable.", 502);
  const normalized = normalizeGeolocation(payload, ip, source);
  if (normalized.ip === ip && normalized.latitude === null && normalized.longitude === null && !normalized.country) {
    throw new LookupError("The IP lookup provider returned no location data.", 502);
  }
  return normalized;
}

function haversineKm(latitude1, longitude1, latitude2, longitude2) {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const deltaLatitude = toRadians(latitude2 - latitude1);
  const deltaLongitude = toRadians(longitude2 - longitude1);
  const value = Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(latitude1)) * Math.cos(toRadians(latitude2)) * Math.sin(deltaLongitude / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value)));
}

function viewerDistance(request, result) {
  const latitude = numberOrNull(request.cf?.latitude);
  const longitude = numberOrNull(request.cf?.longitude);
  if (latitude === null || longitude === null || result.latitude === null || result.longitude === null) return null;
  return haversineKm(latitude, longitude, result.latitude, result.longitude);
}

function viewerCoordinates(request) {
  const latitude = numberOrNull(request.cf?.latitude);
  const longitude = numberOrNull(request.cf?.longitude);
  return latitude !== null && longitude !== null ? { latitude, longitude } : null;
}

async function optionalIpDetails(ip, version, env) {
  if (!env.IPWHO_API_KEY) return { ip, version };
  try { return await lookupIpRecord(ip, env); }
  catch { return { ip, version }; }
}

function isPrivateResolvedAddress(ip) {
  const ipv4 = parseIpv4(ip);
  if (ipv4) return isPrivateIpv4(ipv4);
  const value = ip.toLowerCase();
  return value === "::" || value === "::1" || /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(value) || value.startsWith("2001:db8:");
}

export async function lookupQuery(query, request, env) {
  const rawQuery = String(query || "").trim();
  const target = ["me", "my ip", "my-ip"].includes(rawQuery.toLowerCase())
    ? (() => {
      const currentIp = request.headers.get("CF-Connecting-IP") || "";
      if (!currentIp) throw new LookupError("Cloudflare could not determine the current public IP.", 502);
      return { kind: "ip", ip: currentIp, version: currentIp.includes(":") ? "IPv6" : "IPv4" };
    })()
    : normalizeDomainInput(rawQuery);
  if (target.kind === "ip") {
    const result = await optionalIpDetails(target.ip, target.version, env);
    return {
      query: target.ip,
      targetType: "ip",
      dns: null,
      addresses: [result],
      viewerCoordinates: viewerCoordinates(request),
      distanceFromViewerKm: null,
      map: { latitude: result.latitude ?? null, longitude: result.longitude ?? null, accuracyRadiusKm: result.accuracyRadiusKm ?? null },
    };
  }

  const [a, aaaa] = await Promise.all([dnsQuery(target.domain, "A"), dnsQuery(target.domain, "AAAA")]);
  const records = [...a.answers, ...aaaa.answers];
  const addressRecords = records.filter((record) => record.type === "A" || record.type === "AAAA");
  if (!addressRecords.length) throw new LookupError("No public A or AAAA records were found for this domain.", 404);
  const selectedAddresses = [...new Map(addressRecords.map((record) => [record.value, record])).values()].slice(0, 2);
  const addressResults = await Promise.all(selectedAddresses.map(async (record) => {
    if (isPrivateResolvedAddress(record.value)) {
      return { ip: record.value, version: record.type === "A" ? "IPv4" : "IPv6", private: true, source: "DNS" };
    }
    return optionalIpDetails(record.value, record.type === "A" ? "IPv4" : "IPv6", env);
  }));
  return {
    query: target.domain,
    targetType: "domain",
    dns: { resolver: "Cloudflare DNS over HTTPS", records },
    addresses: addressResults,
    viewerCoordinates: viewerCoordinates(request),
    distanceFromViewerKm: null,
    map: { latitude: null, longitude: null, accuracyRadiusKm: null },
  };
}

export async function lookupDnsRecords(domainInput) {
  const target = normalizeDomainInput(domainInput);
  if (target.kind !== "domain") throw new LookupError("DNS diagnostics require a domain name.");
  const types = ["A", "AAAA", "CNAME", "MX", "NS"];
  const responses = await Promise.all(types.map((type) => dnsQuery(target.domain, type)));
  const records = Object.fromEntries(types.map((type, index) => [type, responses[index].answers]));
  return { domain: target.domain, resolver: "Cloudflare DNS over HTTPS", records };
}
