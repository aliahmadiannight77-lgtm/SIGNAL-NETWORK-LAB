const FREE_IP_API = "https://free.freeipapi.com/api/v1/json";
const IPWHO_IS = "https://ipwho.is";

export class GeoLookupError extends Error {
  constructor(message) {
    super(message);
    this.name = "GeoLookupError";
  }
}

function finiteOrNull(value) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalize(payload, ip, source) {
  const value = payload?.data || payload || {};
  const connection = value.connection || {};
  const timezone = value.timezone || value.time_zone || {};
  const security = value.security || {};
  const timezones = value.timeZones || value.timezones;
  const singleTimezone = Array.isArray(timezones) && timezones.length === 1 ? timezones[0] : null;
  return {
    ip: value.ip || value.ipAddress || ip,
    version: value.type || (value.ipVersion ? `IPv${value.ipVersion}` : ip.includes(":") ? "IPv6" : "IPv4"),
    continent: value.continent || value.continent_name || null,
    continentCode: value.continent_code || value.continentCode || null,
    country: value.country || value.countryName || null,
    countryCode: value.country_code || value.countryCode || null,
    region: value.region || value.region_name || value.regionName || null,
    regionCode: value.region_code || value.regionCode || null,
    city: value.city || value.cityName || null,
    latitude: finiteOrNull(value.latitude ?? value.location?.latitude),
    longitude: finiteOrNull(value.longitude ?? value.location?.longitude),
    accuracyRadiusKm: finiteOrNull(value.accuracy_radius ?? value.accuracyRadiusKm ?? value.location?.accuracy_radius),
    postal: value.postal || value.postal_code || value.zipCode || null,
    flag: value.flag?.emoji || value.flag || null,
    timezone: typeof timezone === "string" ? timezone : timezone.id || timezone.time_zone || timezone.name || singleTimezone,
    asn: connection.asn ?? connection.asn_number ?? value.asn ?? null,
    organization: connection.org || connection.organization || value.asOrganization || value.asnOrganization || null,
    isp: connection.isp || value.isp || null,
    networkDomain: connection.domain || value.domain || null,
    connectionType: connection.type || connection.connection_type || value.connection_type || null,
    security: {
      vpn: typeof (security.vpn ?? security.isVpn ?? security.is_vpn) === "boolean" ? (security.vpn ?? security.isVpn ?? security.is_vpn) : null,
      proxy: typeof (security.proxy ?? security.isProxy ?? security.is_proxy ?? value.isProxy) === "boolean" ? (security.proxy ?? security.isProxy ?? security.is_proxy ?? value.isProxy) : null,
      tor: typeof (security.tor ?? security.isTor ?? security.is_tor) === "boolean" ? (security.tor ?? security.isTor ?? security.is_tor) : null,
      hosting: typeof (security.hosting ?? security.isHosting ?? security.is_hosting) === "boolean" ? (security.hosting ?? security.isHosting ?? security.is_hosting) : null,
      threat: security.isThreat ?? security.threat ?? null,
    },
    source,
  };
}

async function requestJson(url) {
  let response;
  try {
    response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(7000) });
  } catch {
    throw new GeoLookupError("Network geolocation service is unreachable.");
  }
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) throw new GeoLookupError(`Geolocation service returned HTTP ${response.status}.`);
  if (!payload || payload.success === false || payload.error === true) {
    throw new GeoLookupError(payload?.message || payload?.reason || "Geolocation service returned no result.");
  }
  return payload;
}

export async function lookupPublicIp(ip) {
  const providers = [
    {
      url: (() => {
        const url = new URL(`${IPWHO_IS}/${encodeURIComponent(ip)}`);
        url.searchParams.set("fields", "success,message,ip,type,continent,continent_code,country,country_code,region,region_code,city,latitude,longitude,postal,flag.emoji,connection,timezone,security");
        return url;
      })(),
      source: "IPWho.is geolocation",
    },
    { url: `${FREE_IP_API}/${encodeURIComponent(ip)}`, source: "FreeIPAPI fallback" },
  ];
  let lastError;
  for (const provider of providers) {
    try {
      const payload = await requestJson(provider.url);
      const result = normalize(payload, ip, provider.source);
      if (result.latitude === null && result.longitude === null && !result.country) {
        throw new GeoLookupError("Geolocation service returned no location data.");
      }
      return result;
    } catch (error) { lastError = error; }
  }
  throw lastError || new GeoLookupError("Geolocation lookup failed.");
}
