import { LookupError, lookupDnsRecords, lookupQuery } from "./worker/lookup.js";
import { handleNetworkInfo, handlePing, handleSpeedTest } from "./worker/diagnostics.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/lookup") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      try {
        const result = await lookupQuery(url.searchParams.get("q") || "", request, env);
        return Response.json(result, { headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } });
      } catch (error) {
        const status = error instanceof LookupError ? error.status : 502;
        return Response.json({ error: error instanceof LookupError ? error.message : "IP lookup is temporarily unavailable." }, {
          status,
          headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" },
        });
      }
    }

    if (url.pathname === "/api/dns") {
      if (request.method !== "GET") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      }
      try {
        const result = await lookupDnsRecords(url.searchParams.get("domain") || "");
        return Response.json(result, { headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } });
      } catch (error) {
        const status = error instanceof LookupError ? error.status : 502;
        return Response.json({ error: error instanceof LookupError ? error.message : "DNS lookup is temporarily unavailable." }, {
          status,
          headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" },
        });
      }
    }

    if (url.pathname === "/api/network") {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      return handleNetworkInfo(request);
    }

    if (url.pathname === "/api/ping") {
      return handlePing(request);
    }

    if (url.pathname === "/api/speed/download" || url.pathname === "/api/speed/upload") {
      return handleSpeedTest(request, url);
    }

    if (url.pathname === "/api/consent") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", {
          status: 405,
          headers: { Allow: "POST" },
        });
      }
      if (request.headers.get("Origin") !== url.origin) {
        return Response.json({ error: "This report can only be shared from this site." }, { status: 403, headers: { "Cache-Control": "no-store" } });
      }

      let submitted = {};
      try {
        const body = await request.text();
        if (body.length > 2048) {
          return new Response("Payload too large", { status: 413 });
        }
        submitted = body ? JSON.parse(body) : {};
      } catch {
        return new Response("Invalid JSON", { status: 400 });
      }
      if (submitted?.consent !== true) {
        return Response.json({ error: "Explicit report consent is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }

      const cleanValue = (value) =>
        typeof value === "string" && value.length <= 120 ? value : "unavailable";
      const cleanNumber = (value) => Number.isFinite(value) && value >= 0 ? value : null;
      const boundedNumber = (value, min, max) => Number.isFinite(value) && value >= min && value <= max ? value : null;
      const cleanBoolean = (value) => typeof value === "boolean" ? value : null;
      const connection = {
        type: cleanValue(submitted?.connection?.type),
        effectiveType: cleanValue(submitted?.connection?.effectiveType),
        downlink: cleanNumber(submitted?.connection?.downlink),
        rtt: cleanNumber(submitted?.connection?.rtt),
        saveData: cleanBoolean(submitted?.connection?.saveData),
        measuredPingMs: boundedNumber(submitted?.connection?.measuredPingMs, 0, 10000),
        pingSpreadMs: boundedNumber(submitted?.connection?.pingSpreadMs, 0, 10000),
        pingSamples: Number.isSafeInteger(submitted?.connection?.pingSamples)
          ? Math.max(0, Math.min(3, submitted.connection.pingSamples))
          : 0,
      };
      const latitude = boundedNumber(submitted?.preciseLocation?.latitude, -90, 90);
      const longitude = boundedNumber(submitted?.preciseLocation?.longitude, -180, 180);
      const accuracy = boundedNumber(submitted?.preciseLocation?.accuracy, 0.1, 100000);
      const preciseLocation = latitude === null || longitude === null
        ? null
        : { latitude, longitude, accuracy };

      // Cloudflare metadata and browser hints are shared only after consent.
      // Avoid writing personal connection details to Worker console logs.
      const ip = request.headers.get("CF-Connecting-IP") || "unavailable";
      const cf = request.cf || {};
      // The report uses Cloudflare's approximate request metadata. IP lookups
      // are performed by the visitor's browser only after a lookup is requested.
      const geo = null;
      const location = {
        city: cleanValue(geo?.city || cf.city),
        region: cleanValue(geo?.region || cf.region),
        country: cleanValue(geo?.country || cf.country || request.headers.get("CF-IPCountry")),
        countryCode: cleanValue(geo?.countryCode || cf.country || request.headers.get("CF-IPCountry")),
        continent: cleanValue(geo?.continent),
        continentCode: cleanValue(geo?.continentCode),
        latitude: Number.isFinite(geo?.latitude) ? geo.latitude : Number.isFinite(Number(cf.latitude)) ? Number(cf.latitude) : null,
        longitude: Number.isFinite(geo?.longitude) ? geo.longitude : Number.isFinite(Number(cf.longitude)) ? Number(cf.longitude) : null,
        accuracyRadiusKm: geo?.accuracyRadiusKm ?? null,
        timezone: cleanValue(geo?.timezone || cf.timezone),
      };
      const provider = {
        asn: geo?.asn ?? (Number.isSafeInteger(cf.asn) ? cf.asn : null),
        organization: cleanValue(geo?.organization || cf.asOrganization),
        isp: cleanValue(geo?.isp),
        domain: cleanValue(geo?.networkDomain),
        connectionType: cleanValue(geo?.connectionType || connection.type),
      };
      const organizationName = provider.organization.toLowerCase();
      const vpnProviderHint = /\b(vpn|proxy|mullvad|nordvpn|expressvpn|protonvpn|surfshark|cyberghost|windscribe)\b/i.test(organizationName);
      const hostingHint = /\b(hosting|datacenter|data center|vps|virtual private server)\b/i.test(organizationName);
      const vpnSignal = geo?.security?.vpn;
      const ipAssessment = {
        version: ip.includes(":") ? "IPv6" : /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip) ? "IPv4" : "Unknown",
        stability: "Unknown from one visit",
        stabilityCode: "single_observation",
        vpnHint: vpnSignal === true
          ? "VPN signal from geolocation provider"
          : vpnSignal === false
            ? "Provider did not flag VPN"
            : vpnProviderHint
              ? "Possible VPN/proxy provider match"
              : hostingHint
                ? "Hosting/data-center network; VPN possible"
                : "No obvious VPN/hosting indicator",
        vpnCode: vpnSignal === true ? "vpn_detected" : vpnSignal === false ? "vpn_not_flagged" : vpnProviderHint ? "vpn_match" : hostingHint ? "hosting_hint" : "no_obvious_hint",
        vpnBasis: vpnSignal !== null && vpnSignal !== undefined
          ? `IP intelligence: ${geo.source}`
          : "ASN organization name; not conclusive",
        tor: geo?.security?.tor ?? null,
        proxy: geo?.security?.proxy ?? null,
        hosting: geo?.security?.hosting ?? null,
        threat: geo?.security?.threat ?? null,
        geolocationSource: geo?.source || "Cloudflare request metadata",
      };
      const transport = {
        protocol: cleanValue(cf.httpProtocol),
        tlsVersion: cleanValue(cf.tlsVersion),
        colo: cleanValue(cf.colo),
        edgeRttMs: Number.isFinite(cf.clientQuicRtt)
          ? cf.clientQuicRtt
          : Number.isFinite(cf.clientTcpRtt) ? cf.clientTcpRtt : null,
      };

      let telegram = "not_configured";
      if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
        const receivedAt = new Date().toISOString();
        const plainMessageSections = [
          ["🛰️ CONNECTION REPORT · ✅ VISITOR CONSENTED"],
          ["📍 LOCATION & IP", `🌐 Public IP: ${ip}`, `🔢 IP version: ${ipAssessment.version}`, `📈 IP stability: ${ipAssessment.stability}`, `🕵️ VPN/proxy hint: ${ipAssessment.vpnHint}`, `ℹ️ VPN check: ${ipAssessment.vpnBasis}`, `🗺️ Estimated place: ${[location.city, location.region, location.country].filter((v) => v !== "unavailable").join(", ") || "unavailable"}`, `🌎 Country / continent code: ${location.countryCode} / ${location.continentCode}`, `🧭 Approximate coordinates: ${location.latitude ?? "unavailable"}, ${location.longitude ?? "unavailable"} (±${location.accuracyRadiusKm ?? "?"} km)`, `🎯 Precise GPS: ${preciseLocation ? `${preciseLocation.latitude}, ${preciseLocation.longitude} (±${preciseLocation.accuracy ?? "unknown"} m)` : "not shared"}`, `🕰️ Timezone: ${location.timezone}`],
          ["📶 NETWORK", `🏢 Provider: ${provider.organization}`, `🛜 ISP: ${provider.isp}`, `🔢 ASN: ${provider.asn ?? "unavailable"}`, `🧩 Network type: ${provider.connectionType}`, `🛡️ Proxy / Tor / hosting: ${ipAssessment.proxy ?? "unavailable"} / ${ipAssessment.tor ?? "unavailable"} / ${ipAssessment.hosting ?? "unavailable"}`, `⚠️ Threat signal: ${ipAssessment.threat ?? "unavailable"}`, `📡 Browser connection: ${connection.type}`, `📊 Browser quality: ${connection.effectiveType}`, `⬇️ Downlink estimate: ${connection.downlink === null ? "unavailable" : `${connection.downlink} Mbps`}`, `⏱️ Browser RTT estimate: ${connection.rtt === null ? "unavailable" : `${connection.rtt} ms`}`, `⚡ Live ping median: ${connection.measuredPingMs === null ? "unavailable" : `${connection.measuredPingMs} ms from ${connection.pingSamples} probes`}`, `↕️ Ping spread: ${connection.pingSpreadMs === null ? "unavailable" : `${connection.pingSpreadMs} ms`}`, `💾 Data saver: ${connection.saveData === null ? "unavailable" : connection.saveData ? "enabled" : "disabled"}`],
          ["🔐 CONNECTION SECURITY", `📡 Cloudflare client RTT: ${transport.edgeRttMs === null ? "unavailable" : `${transport.edgeRttMs} ms`}`, `🔗 Protocol: ${transport.protocol}`, `🛡️ TLS: ${transport.tlsVersion}`, `☁️ Cloudflare edge: ${transport.colo}`, `🕒 Received: ${receivedAt}`],
        ];
        const plainMessage = plainMessageSections.map((section) => section.join("\n")).join("\n\n");

        const htmlEscape = (value) => String(value)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;")
          .replaceAll("'", "&#39;");
        const estimatedLocation = [location.city, location.region, location.country]
          .filter((value) => value !== "unavailable")
          .join(", ") || "unavailable";
        const preciseText = preciseLocation
          ? `${preciseLocation.latitude}, ${preciseLocation.longitude} (±${preciseLocation.accuracy ?? "?"} m)`
          : "Not shared";
        const widgetSections = [
          ["📍 LOCATION & IP", [
            ["🔢 IP version", ipAssessment.version],
            ["📈 IP stability", ipAssessment.stability],
            ["🕵️ VPN/proxy hint", ipAssessment.vpnHint],
            ["ℹ️ VPN check", ipAssessment.vpnBasis],
            ["🏳️ Country code", location.countryCode],
            ["🌎 Continent", `${location.continent} (${location.continentCode})`],
            ["🗺️ Estimated place", estimatedLocation],
            ["🧭 Approximate coordinates", `${location.latitude ?? "?"}, ${location.longitude ?? "?"} (±${location.accuracyRadiusKm ?? "?"} km)`],
            ["🕰️ Timezone", location.timezone],
            ["🎯 Precise GPS", preciseText],
          ]],
          ["📶 NETWORK", [
            ["🏢 Provider / organization", provider.organization],
            ["🛜 ISP", provider.isp],
            ["🔢 ASN", provider.asn ?? "unavailable"],
            ["🧩 Network type", provider.connectionType],
            ["🛡️ VPN signal", ipAssessment.vpnHint],
            ["⚠️ Threat signal", ipAssessment.threat ?? "unavailable"],
            ["📡 Connection type", connection.type],
            ["📊 Effective type", connection.effectiveType],
            ["⬇️ Downlink estimate", connection.downlink === null ? "unavailable" : `${connection.downlink} Mbps`],
            ["⏱️ Browser RTT estimate", connection.rtt === null ? "unavailable" : `${connection.rtt} ms`],
            ["⚡ Live ping median", connection.measuredPingMs === null ? "unavailable" : `${connection.measuredPingMs} ms (${connection.pingSamples} probes)`],
            ["↕️ Ping spread", connection.pingSpreadMs === null ? "unavailable" : `${connection.pingSpreadMs} ms`],
            ["💾 Data saver", connection.saveData === null ? "unavailable" : connection.saveData ? "Enabled" : "Disabled"],
          ]],
          ["🔐 CONNECTION SECURITY", [
            ["📡 Cloudflare RTT", transport.edgeRttMs === null ? "unavailable" : `${transport.edgeRttMs} ms`],
            ["🔗 Web protocol", transport.protocol],
            ["🛡️ TLS version", transport.tlsVersion],
            ["☁️ Cloudflare edge", transport.colo],
            ["🕒 Received", new Date().toISOString()],
          ]],
        ];
        const sectionHtml = widgetSections.map(([title, rows]) =>
          `<section><div class="section-title">${htmlEscape(title)}</div><table>${rows.map(([key, value]) => `<tr><td class="key">${htmlEscape(key)}</td><td class="value">${htmlEscape(value)}</td></tr>`).join("")}</table></section><div class="section-gap"></div>`,
        ).join("");
        const widgetHtml = `<style>*{box-sizing:border-box}body{margin:0;padding:12px;font:13px system-ui,-apple-system,sans-serif;color:var(--tg-theme-text-color,#26354a);background:var(--tg-theme-bg-color,#fff)}.report{overflow:hidden;border:1px solid var(--tg-theme-section-separator-color,#e3eaf2);border-radius:18px;background:var(--tg-theme-bg-color,#fff)}.top{display:flex;align-items:center;justify-content:space-between;padding:13px 15px;background:var(--tg-theme-secondary-bg-color,#f3f7fc)}.brand{font-size:11px;font-weight:900;letter-spacing:.12em;color:var(--tg-theme-accent-text-color,#2870d5)}.badge{padding:5px 8px;border:1px solid #23a88944;border-radius:20px;color:#16866e;font-size:9px;font-weight:800;letter-spacing:.07em}.hero{padding:15px;background:linear-gradient(125deg,var(--tg-theme-secondary-bg-color,#eef6ff),var(--tg-theme-bg-color,#fff))}.label,.section-title{font-size:9px;font-weight:800;letter-spacing:.13em;color:var(--tg-theme-hint-color,#8090a5)}.ip{margin-top:5px;font-size:clamp(18px,5vw,25px);font-weight:900;letter-spacing:-.04em;overflow-wrap:anywhere;color:var(--tg-theme-text-color,#203956)}.place{margin-top:5px;font-size:12px;color:var(--tg-theme-subtitle-text-color,#62748b)}.stats{display:flex;gap:9px;padding:0 12px 15px;background:var(--tg-theme-secondary-bg-color,#f3f7fc)}.stat{flex:1;min-width:0;padding:10px;border:1px solid var(--tg-theme-section-separator-color,#e0e8f1);border-radius:11px;background:var(--tg-theme-bg-color,#fff)}.stat small{display:block;font-size:8px;font-weight:800;letter-spacing:.08em;color:var(--tg-theme-hint-color,#8090a5)}.stat strong{display:block;margin-top:4px;font-size:11px;overflow-wrap:anywhere}section{margin:0 10px 6px;border:1px solid var(--tg-theme-section-separator-color,#e4eaf2);border-radius:14px;overflow:hidden;background:var(--tg-theme-bg-color,#fff)}.section-gap{height:9px}.section-title{padding:13px 13px 10px;color:var(--tg-theme-accent-text-color,#2870d5);font-size:9px;font-weight:900;letter-spacing:.11em}table{width:100%;border-collapse:separate;border-spacing:0 6px;padding:0 7px 7px}td{padding:11px 12px;vertical-align:top;background:var(--tg-theme-secondary-bg-color,#f6f9fd)}.key{width:43%;font-size:10px;color:var(--tg-theme-hint-color,#8090a5)}.value{text-align:right;font-size:11px;font-weight:700;overflow-wrap:anywhere}tr td:first-child{border-radius:9px 0 0 9px}tr td:last-child{border-radius:0 9px 9px 0}.foot{padding:13px;border-top:1px solid var(--tg-theme-section-separator-color,#e5eaf0);font-size:9px;line-height:1.65;color:var(--tg-theme-hint-color,#8090a5)}</style><div class="report"><div class="top"><span class="brand">🛰️ SIGNAL / CONNECTION REPORT</span><span class="badge">✅ CONSENTED</span></div><div class="hero"><div class="label">🌐 PUBLIC IP ADDRESS</div><div class="ip">${htmlEscape(ip)}</div><div class="place">📍 ${htmlEscape(estimatedLocation)}</div></div><div class="stats"><div class="stat"><small>📡 CONNECTION</small><strong>${htmlEscape(connection.type)}</strong></div><div class="stat"><small>📊 QUALITY</small><strong>${htmlEscape(connection.effectiveType)}</strong></div><div class="stat"><small>⚡ LIVE PING</small><strong>${connection.measuredPingMs === null ? "—" : `${connection.measuredPingMs} ms`}</strong></div></div>${sectionHtml}<div class="foot">${preciseLocation ? "🎯 Precise GPS shared with browser permission." : "📍 Precise GPS was not shared."} · IP-based location is approximate · 🕒 ${htmlEscape(new Date().toISOString())}</div></div>`;

        try {
          const widgetResponse = await fetch(
            `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendWidget`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: env.TELEGRAM_CHAT_ID,
                html: widgetHtml,
                width: 0,
                caption: "🛰️ Connection report · ✅ visitor consented",
              }),
            },
          );
          if (widgetResponse.ok) {
            telegram = "widget_sent";
          } else {
            // Older Telegram clients/API deployments can still receive a plain text report.
            const fallbackResponse = await fetch(
              `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: plainMessage }),
              },
            );
            telegram = fallbackResponse.ok ? "text_sent" : "failed";
            if (!fallbackResponse.ok) console.error("Telegram delivery failed", fallbackResponse.status);
          }
        } catch {
          telegram = "failed";
          console.error("Telegram delivery request failed");
        }
      }

      return Response.json(
        { ip, ipAssessment, location, preciseLocation, provider, connection, transport, telegram },
        { headers: { "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } },
      );
    }

    return env.ASSETS.fetch(request);
  }
};
