import { lookupPublicIp } from "./geolocation.js";

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function getJson(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { cache: "no-store", ...options });
  } catch {
    throw new ApiError("network");
  }
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok) throw new ApiError(payload?.error || "service", response.status);
  return payload;
}

export function lookupIpOrDomain(query) {
  return getJson(`/api/lookup?q=${encodeURIComponent(query)}`).then(async (result) => {
    result.addresses = await Promise.all((result.addresses || []).map(async (address) => {
      let enriched = address;
      if (!address.private && !address.lookupError && !(address.country && Number.isFinite(address.latitude) && Number.isFinite(address.longitude))) {
        try { enriched = { ...address, ...await lookupPublicIp(address.ip) }; }
        catch { enriched = { ...address, lookupError: true }; }
      }
      return {
        ...enriched,
        distanceFromViewerKm: distanceKm(result.viewerCoordinates?.latitude, result.viewerCoordinates?.longitude, enriched.latitude, enriched.longitude),
      };
    }));
    const located = result.addresses.find((address) => Number.isFinite(address.latitude) && Number.isFinite(address.longitude));
    const representative = located || result.addresses[0] || {};
    result.map = {
      latitude: representative.latitude ?? null,
      longitude: representative.longitude ?? null,
      accuracyRadiusKm: representative.accuracyRadiusKm ?? null,
    };
    result.distanceFromViewerKm = representative.distanceFromViewerKm ?? null;
    return result;
  });
}

function distanceKm(latitude1, longitude1, latitude2, longitude2) {
  const values = [latitude1, longitude1, latitude2, longitude2];
  if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  const radians = (degrees) => degrees * Math.PI / 180;
  const [lat1, lon1, lat2, lon2] = values;
  const deltaLat = radians(lat2 - lat1);
  const deltaLon = radians(lon2 - lon1);
  const haversine = Math.sin(deltaLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(deltaLon / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine)));
}

export function checkDns(domain) {
  return getJson(`/api/dns?domain=${encodeURIComponent(domain)}`);
}

export async function runNetworkDiagnostics(onProgress = () => {}) {
  const infoPromise = getJson("/api/network").catch(() => null);
  const samples = [];
  const probeSamples = [];
  const total = 8;
  for (let index = 0; index < total; index += 1) {
    const started = performance.now();
    let latencyMs = null;
    try {
      const response = await fetch(`/api/ping?probe=${Date.now()}-${index}`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(1800),
      });
      if (response.status === 204) {
        latencyMs = Math.round(performance.now() - started);
        samples.push(latencyMs);
      }
    } catch {
      // Failed HTTP probes count toward the loss estimate.
    }
    probeSamples.push({ attempt: index + 1, latencyMs });
    onProgress(index + 1, total);
  }
  const info = await infoPromise;
  const ordered = [...samples].sort((a, b) => a - b);
  const latencyMs = ordered.length ? ordered[Math.floor(ordered.length / 2)] : null;
  const differences = samples.slice(1).map((value, index) => Math.abs(value - samples[index]));
  const jitterMs = differences.length ? Math.round(differences.reduce((sum, value) => sum + value, 0) / differences.length) : null;
  const packetLossPercent = Math.round(((total - samples.length) / total) * 100);
  let stability = "unstable";
  if (samples.length === 0 || packetLossPercent >= 25 || (jitterMs !== null && jitterMs >= 100)) stability = "unstable";
  else if (packetLossPercent === 0 && latencyMs !== null && latencyMs < 120 && jitterMs < 30) stability = "stable";
  else stability = "moderate";
  return { ...info, latencyMs, jitterMs, packetLossPercent, successfulProbes: samples.length, totalProbes: total, stability, probeSamples };
}

function makeUploadPayload(bytes) {
  const data = new Uint8Array(bytes);
  data.fill(0x5a);
  return data;
}

export async function runSpeedTest(onProgress = () => {}) {
  const downloadBytes = 2 * 1024 * 1024;
  const uploadBytes = 1024 * 1024;
  onProgress("download");
  const downloadStart = performance.now();
  let downloadResponse;
  try {
    downloadResponse = await fetch(`/api/speed/download?bytes=${downloadBytes}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new ApiError("speed_network");
  }
  if (!downloadResponse.ok) throw new ApiError("speed_download", downloadResponse.status);
  const received = await downloadResponse.arrayBuffer();
  const downloadSeconds = Math.max((performance.now() - downloadStart) / 1000, 0.001);
  const actualDownloadMbps = (received.byteLength * 8) / downloadSeconds / 1_000_000;

  onProgress("upload");
  const payload = makeUploadPayload(uploadBytes);
  const uploadStart = performance.now();
  let uploadResponse;
  try {
    uploadResponse = await fetch("/api/speed/upload", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: payload,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new ApiError("speed_network");
  }
  if (!uploadResponse.ok) throw new ApiError("speed_upload", uploadResponse.status);
  const uploaded = await uploadResponse.json();
  const uploadSeconds = Math.max((performance.now() - uploadStart) / 1000, 0.001);
  const actualUploadMbps = (uploaded.bytesReceived * 8) / uploadSeconds / 1_000_000;
  return {
    downloadMbps: actualDownloadMbps,
    uploadMbps: actualUploadMbps,
    bytesDownloaded: received.byteLength,
    bytesUploaded: uploaded.bytesReceived,
    durationMs: Math.round(downloadSeconds * 1000 + uploadSeconds * 1000),
  };
}
