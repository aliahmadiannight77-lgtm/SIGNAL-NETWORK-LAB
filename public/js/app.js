import { COPY, LANGUAGES } from "./i18n.js";
import { FEATURE_COPY } from "./features-i18n.js";
import { ApiError, checkDns, lookupIpOrDomain, runNetworkDiagnostics, runSpeedTest } from "./api.js";
import { createWorldMap } from "./map.js";

const LANGUAGE_KEY = "signal-language";
const root = document.documentElement;
const languageButton = document.getElementById("languageButton");
const languageMenu = document.getElementById("languageMenu");
const languageSelectLabel = document.getElementById("languageLabel");
const languageMenuValue = document.getElementById("languageCurrent");
const lookupInput = document.getElementById("lookupInput");
const lookupForm = document.getElementById("lookupForm");
const lookupButton = document.getElementById("lookupButton");
const myIpButton = document.getElementById("myIpButton");
const lookupResults = document.getElementById("lookupResults");
const lookupCards = document.getElementById("lookupCards");
const lookupStatusElement = document.getElementById("lookupStatus");
const diagnosticsButton = document.getElementById("diagnosticsButton");
const dnsButton = document.getElementById("dnsToolButton");
const speedButton = document.getElementById("speedButton");
const includePreciseLocation = document.getElementById("includePreciseLocation");
const shareButton = document.getElementById("shareReportButton");
const report = document.getElementById("report");
const reportCards = document.getElementById("cards");
const delivery = document.getElementById("delivery");

let language = "en";
let latestReport = null;
let latestLookupResult = null;
let worldMapPromise = null;
let lookupStatus = { key: "lookupIdle", params: {} };
let shareStatus = { key: "", params: {} };
let diagnosticsStatus = { key: "", params: {} };
let dnsStatus = { key: "", params: {} };
let speedStatus = { key: "", params: {} };
let latestDiagnostics = null;
let latestDnsRecords = null;
let latestSpeedResult = null;

function readPath(object, path) {
  return path.split(".").reduce((value, part) => value?.[part], object);
}

function t(path, params = {}) {
  const template = readPath(FEATURE_COPY[language], path) ?? readPath(FEATURE_COPY.en, path) ??
    readPath(COPY[language], path) ?? readPath(COPY.en, path) ?? path;
  return String(template).replace(/\{(\w+)\}/g, (_, key) => String(params[key] ?? ""));
}

function formatNumber(value, maximumFractionDigits = 2) {
  if (!Number.isFinite(Number(value))) return t("valueUnavailable");
  return new Intl.NumberFormat(LANGUAGES[language].locale, { maximumFractionDigits }).format(Number(value));
}

function valueOr(value, fallback = t("valueUnavailable")) {
  return value !== undefined && value !== null && value !== "" && value !== "unavailable" ? String(value) : fallback;
}

function countryName(name, code) {
  if (code && code !== "XX" && code !== "unavailable") {
    try { return new Intl.DisplayNames([LANGUAGES[language].locale], { type: "region" }).of(code) || name || code; }
    catch { return name || code; }
  }
  if (name && name !== "unavailable") return name;
  if (!code || code === "XX" || code === "unavailable") return t("valueUnavailable");
  try { return new Intl.DisplayNames([LANGUAGES[language].locale], { type: "region" }).of(code) || code; }
  catch { return code; }
}

function setText(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

function renderLanguageMenu() {
  languageMenu.replaceChildren();
  for (const [code, config] of Object.entries(LANGUAGES)) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "language-option";
    option.setAttribute("role", "menuitemradio");
    option.setAttribute("aria-checked", String(code === language));
    option.dataset.language = code;
    const flag = document.createElement("span");
    flag.className = "language-flag";
    flag.setAttribute("aria-hidden", "true");
    flag.textContent = config.flag;
    const name = document.createElement("span");
    name.className = "language-name";
    name.textContent = config.nativeName;
    const codeLabel = document.createElement("span");
    codeLabel.className = "language-code";
    codeLabel.textContent = code.toUpperCase();
    option.append(flag, name, codeLabel);
    option.addEventListener("click", () => {
      applyLanguage(code);
      try { localStorage.setItem(LANGUAGE_KEY, code); } catch { /* Keep the choice for this page view. */ }
      closeLanguageMenu();
      languageButton.focus();
    });
    languageMenu.append(option);
  }
}

function openLanguageMenu() {
  languageMenu.hidden = false;
  languageButton.setAttribute("aria-expanded", "true");
  languageMenu.querySelector(`[data-language="${language}"]`)?.focus();
}

function closeLanguageMenu() {
  languageMenu.hidden = true;
  languageButton.setAttribute("aria-expanded", "false");
}

function setStatus(element, state, params = {}) {
  if (!element) return;
  element.dataset.state = state;
  element.textContent = state ? t(state, params) : "";
}

function renderStaticCopy() {
  document.title = t("pageTitle");
  root.lang = language === "zh" ? "zh-CN" : language;
  root.dir = LANGUAGES[language].direction;
  document.getElementById("heroImage").alt = t("heroImageAlt");
  languageButton.setAttribute("aria-label", t("languageLabel"));
  languageButton.setAttribute("aria-expanded", String(!languageMenu.hidden));
  languageMenu.setAttribute("aria-label", t("languageLabel"));
  languageSelectLabel.textContent = t("languageLabel");
  const config = LANGUAGES[language];
  document.getElementById("languageFlag").textContent = config.flag;
  languageMenuValue.textContent = config.nativeName;

  const copy = [
    ["navTools", "navTools"], ["navApi", "navApi"], ["navSettings", "navSettings"],
    ["liveLabel", "liveLabel"], ["heroEyebrow", "heroEyebrow"], ["homeTitle", "homeTitle"],
    ["homeAccent", "homeAccent"], ["homeDescription", "homeDescription"], ["heroAction", "heroAction"],
    ["heroPrivacy", "heroPrivacy"], ["heroChip", "liveLabel"], ["lookupEyebrow", "lookupEyebrow"],
    ["lookupTag", "lookupTag"], ["resultsEyebrow", "resultsEyebrow"],
    ["lookupTitle", "lookupTitle"], ["lookupInputLabel", "lookupPlaceholder"],
    ["lookupButton", "lookupButton"], ["myIpButton", "myIpButton"],
    ["lookupResultsTitle", "lookupResults"], ["mapEyebrow", "resultCoordinates"],
    ["mapTitle", "mapTitle"], ["mapCredit", "mapCredit"], ["mapLegendText", "mapLegendText"],
    ["securitySummaryEyebrow", "securitySummaryEyebrow"], ["securitySummaryTitle", "securitySummaryTitle"],
    ["securitySummaryText", "securitySummaryText"], ["signalCoverageTitle", "signalCoverageTitle"],
    ["signalCoverageNote", "signalCoverageNote"], ["signalsEyebrow", "securitySignalsEyebrow"],
    ["signalsTitle", "securitySignalsTitle"], ["riskGuidance", "riskGuidance"],
    ["detailsEyebrow", "detailsEyebrow"], ["detailsTitle", "detailsTitle"],
    ["dnsTitle", "resultDns"],
    ["toolsEyebrow", "toolsEyebrow"], ["toolsTitle", "toolsTitle"],
    ["diagnosticsTitle", "diagnosticsTitle"], ["diagnosticsDescription", "diagnosticsDescription"],
    ["diagnosticsButton", "diagnosticsButton"], ["dnsToolTitle", "dnsToolTitle"],
    ["dnsToolDescription", "dnsToolDescription"], ["dnsToolButton", "dnsButton"],
    ["speedTitle", "speedTitle"], ["speedDescription", "speedDescription"],
    ["speedNotice", "speedNotice"], ["speedCaveat", "speedCaveat"], ["speedButton", "speedButton"],
    ["shareEyebrow", "shareEyebrow"], ["shareTitle", "shareTitle"],
    ["shareDescription", "shareDescription"], ["shareNotice", "shareNotice"],
    ["gpsLead", "gpsLead"], ["gpsBody", "gpsBody"], ["shareReportButton", "shareButton"],
    ["educationTitle", "educationTitle"], ["educationApprox", "educationApprox"],
    ["educationVpn", "educationVpn"], ["educationIp", "educationIp"],
    ["apiTitle", "apiTitle"], ["apiDescription", "apiDescription"],
    ["apiLookup", "apiLookup"], ["apiDns", "apiDns"], ["apiNetwork", "apiNetwork"],
    ["apiPing", "apiPing"], ["apiSpeed", "apiSpeed"], ["apiProvider", "apiProvider"],
    ["settingsTitle", "settingsTitle"], ["settingsText", "settingsText"],
    ["reportEyebrow", "shareEyebrow"], ["reportHeading", "reportHeading"], ["copyLabel", "copyLabel"],
    ["downloadLabel", "downloadLabel"], ["footerMeta", "footerMeta"],
  ];
  for (const [id, key] of copy) setText(id, t(key));
  lookupInput.placeholder = t("lookupPlaceholder");
  document.getElementById("lookupNotice").textContent = t("lookupNotice");
  document.getElementById("mapNote").textContent = t("mapApproximate");
  document.getElementById("privacyHint").textContent = t("privacyHint");
  document.getElementById("toolsTag").textContent = t("navTools");
  document.getElementById("signalCoverageMeter").setAttribute("aria-label", t("signalCoverageNote"));

  renderLanguageMenu();
  setStatus(lookupStatusElement, lookupStatus.key, lookupStatus.params);
  setStatus(document.getElementById("shareStatus"), shareStatus.key, shareStatus.params);
  setStatus(document.getElementById("diagnosticsStatus"), diagnosticsStatus.key, diagnosticsStatus.params);
  setStatus(document.getElementById("dnsToolStatus"), dnsStatus.key, dnsStatus.params);
  setStatus(document.getElementById("speedStatus"), speedStatus.key, speedStatus.params);
  if (latestReport) renderReport(latestReport);
  if (latestLookupResult) renderLookupResult(latestLookupResult);
  if (latestDiagnostics) renderDiagnostics(latestDiagnostics);
  if (latestDnsRecords) renderDnsRecords(document.getElementById("dnsToolResults"), latestDnsRecords);
  if (latestSpeedResult) renderSpeedResults(latestSpeedResult.speed, latestSpeedResult.diagnostics);
}

function detectLanguage() {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    if (saved && LANGUAGES[saved]) return saved;
  } catch { /* Use the browser language when storage is disabled. */ }
  const browserLanguage = (navigator.language || "en").toLowerCase();
  return Object.keys(LANGUAGES).find((code) => browserLanguage === code || browserLanguage.startsWith(`${code}-`)) || "en";
}

function applyLanguage(nextLanguage) {
  language = LANGUAGES[nextLanguage] ? nextLanguage : "en";
  renderStaticCopy();
}

languageButton.addEventListener("click", () => languageMenu.hidden ? openLanguageMenu() : closeLanguageMenu());
document.addEventListener("click", (event) => {
  if (!event.target.closest(".language-picker")) closeLanguageMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !languageMenu.hidden) {
    closeLanguageMenu();
    languageButton.focus();
  }
  if (!languageMenu.hidden && ["ArrowDown", "ArrowUp"].includes(event.key)) {
    const options = [...languageMenu.querySelectorAll("button")];
    const index = options.indexOf(document.activeElement);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    options[(index + direction + options.length) % options.length]?.focus();
    event.preventDefault();
  }
});

function formatConnectionType(value) {
  const key = ({ cellular: "cellular", wifi: "wifi", ethernet: "ethernet", bluetooth: "bluetooth", none: "none" })[value];
  return key ? t(`networkTypes.${key}`) : valueOr(value, t("valueNotReported"));
}

function metricCard(label, value, note = "", wide = false) {
  const card = document.createElement("article");
  card.className = `metric${wide ? " wide" : ""}`;
  const title = document.createElement("span");
  title.className = "metric-label";
  const dot = document.createElement("b");
  const text = document.createElement("span");
  text.textContent = label;
  title.append(dot, text);
  const content = document.createElement("strong");
  content.className = "metric-value";
  content.dir = "auto";
  content.textContent = valueOr(value);
  card.append(title, content);
  if (note) {
    const sub = document.createElement("span");
    sub.className = "metric-sub";
    sub.textContent = note;
    card.append(sub);
  }
  return card;
}

function localizedSignal(value) {
  if (value === true) return t("valueYes");
  if (value === false) return t("valueNo");
  return t("valueNotReported");
}

function vpnSummary(item) {
  if (typeof item.security?.vpn === "boolean") return localizedSignal(item.security.vpn);
  const org = `${item.organization || ""} ${item.isp || ""}`;
  if (/\b(vpn|proxy|mullvad|nordvpn|expressvpn|protonvpn|surfshark|cyberghost|windscribe)\b/i.test(org)) {
    return `${t("valuePossible")} · ${t("valueHeuristic")}`;
  }
  return t("valueNotReported");
}

function renderAddressRecord(item, result) {
  const article = document.createElement("article");
  article.className = "result-record";
  const heading = document.createElement("div");
  heading.className = "result-record-heading";
  const title = document.createElement("h3");
  title.textContent = valueOr(item.ip, t("valueUnavailable"));
  const badge = document.createElement("span");
  badge.className = "ip-badge";
  badge.textContent = valueOr(item.version, t("valueUnknown"));
  heading.append(title, badge);
  article.append(heading);

  const grid = document.createElement("div");
  grid.className = "cards result-metrics";
  const country = countryName(item.country, item.countryCode);
  const coordinates = Number.isFinite(item.latitude) && Number.isFinite(item.longitude)
    ? `${formatNumber(item.latitude, 4)}, ${formatNumber(item.longitude, 4)}` : null;
  const asn = item.asn ? `AS${item.asn}` : null;
  const accuracy = Number.isFinite(item.accuracyRadiusKm) ? t("mapAccuracy", { km: formatNumber(item.accuracyRadiusKm, 0) }) : "";
  const distance = Number.isFinite(item.distanceFromViewerKm ?? result.distanceFromViewerKm)
    ? t("mapDistance", { km: formatNumber(item.distanceFromViewerKm ?? result.distanceFromViewerKm, 0) }) : "";
  const entries = [
    ["resultIp", item.ip, "", true], ["resultVersion", item.version],
    ["resultCountry", country], ["resultContinent", item.continent ? `${item.continent}${item.continentCode ? ` (${item.continentCode})` : ""}` : null],
    ["resultRegion", item.region], ["resultCity", item.city], ["resultCoordinates", coordinates, t("valueApproximate")],
    ["resultTimezone", item.timezone], ["resultISP", item.isp], ["resultOrg", item.organization],
    ["resultASN", asn], ["resultConnection", item.connectionType],
    ["resultStability", t("valueNotDeterminable")], ["resultAccuracy", accuracy || t("valueNotReported")],
    ["resultDistance", distance || t("valueNotReported")],
  ];
  for (const [label, value, note, wide] of entries) grid.append(metricCard(t(label), value, note, wide));
  article.append(grid);
  if (item.lookupError) {
    const error = document.createElement("p");
    error.className = "inline-status";
    error.textContent = t("lookupError");
    article.append(error);
  }
  return article;
}

function renderSecurityIndicators(item) {
  const signals = [
    { key: "resultVPN", value: item.security?.vpn, heuristic: vpnSummary(item) },
    { key: "resultProxy", value: item.security?.proxy },
    { key: "resultTor", value: item.security?.tor },
    { key: "resultHosting", value: item.security?.hosting },
    { key: "resultThreat", value: item.security?.threat },
  ];
  const known = signals.filter(({ value }) => typeof value === "boolean" || (value !== null && value !== undefined && value !== "")).length;
  const flagged = signals.filter(({ value }) => value === true).length;
  const statusKey = flagged ? "signalsDetected" : known === signals.length ? "noSignals" : "limitedSignals";
  setText("securitySummaryStatus", t(statusKey));
  setText("signalCoverage", t("signalCoverage", { count: known, total: signals.length }));
  const coverage = `${Math.round((known / signals.length) * 100)}%`;
  document.getElementById("signalCoverageMeter").style.setProperty("--coverage", coverage);
  document.getElementById("signalCoverageMeter").setAttribute("aria-label", t("signalCoverage", { count: known, total: signals.length }));

  const list = document.getElementById("signalRows");
  list.replaceChildren();
  for (const signal of signals) {
    const row = document.createElement("div");
    row.className = "signal-row";
    let value;
    let state = "unknown";
    if (typeof signal.value === "boolean") {
      value = localizedSignal(signal.value);
      state = signal.value ? "yes" : "no";
    } else if (signal.value !== null && signal.value !== undefined && signal.value !== "") {
      value = String(signal.value);
      state = "unknown";
    } else {
      value = signal.heuristic || t("valueNotReported");
      if (value.includes(t("valuePossible"))) state = "unknown";
    }
    const dot = document.createElement("i");
    dot.className = "signal-dot";
    dot.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = t(signal.key);
    const result = document.createElement("strong");
    result.textContent = valueOr(value);
    row.dataset.state = state;
    row.append(dot, label, result);
    list.append(row);
  }
}

function normalizeDnsRecords(records) {
  if (Array.isArray(records)) {
    const grouped = { A: [], AAAA: [], CNAME: [], MX: [], NS: [] };
    for (const record of records) if (grouped[record.type]) grouped[record.type].push(record);
    return grouped;
  }
  return records || {};
}

function renderDnsRecords(container, records) {
  container.replaceChildren();
  container.hidden = false;
  const groups = normalizeDnsRecords(records);
  const labels = { A: "dnsA", AAAA: "dnsAAAA", CNAME: "dnsCNAME", MX: "dnsMX", NS: "dnsNS" };
  for (const [type, key] of Object.entries(labels)) {
    const entries = groups[type] || [];
    const section = document.createElement("section");
    section.className = "dns-group";
    const heading = document.createElement("h4");
    heading.textContent = t(key);
    section.append(heading);
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "dns-empty";
      empty.textContent = t("dnsEmpty");
      section.append(empty);
    } else {
      for (const record of entries) {
        const code = document.createElement("code");
        code.textContent = `${record.value}${record.ttl ? ` · TTL ${record.ttl}` : ""}`;
        section.append(code);
      }
    }
    container.append(section);
  }
}

function renderLookupResult(result) {
  latestLookupResult = result;
  lookupCards.replaceChildren();
  setText("lookupResultsTitle", t("lookupResults"));
  const providerSource = [...new Set((result.addresses || []).map((item) => item.source).filter(Boolean))].join(" / ");
  const providerLabel = result.targetType === "domain" ? t("lookupDnsProvider") : t("lookupProvider");
  setText("lookupProvider", [providerLabel, providerSource].filter(Boolean).join(" · "));
  for (const item of result.addresses || []) lookupCards.append(renderAddressRecord(item, result));

  const primaryAddress = (result.addresses || []).find((item) => item.security && Object.values(item.security).some((value) => value !== null)) || result.addresses?.[0];
  if (primaryAddress) renderSecurityIndicators(primaryAddress);
  const hasCoordinates = Number.isFinite(result.map?.latitude) && Number.isFinite(result.map?.longitude);
  const mapPanel = document.getElementById("mapPanel");
  mapPanel.hidden = false;
  setText("mapCoordinateBadge", hasCoordinates ? `${formatNumber(result.map.latitude, 3)}, ${formatNumber(result.map.longitude, 3)}` : t("valueUnavailable"));
  const mapNotes = [t(hasCoordinates ? "mapApproximate" : "mapNoCoordinates")];
  if (hasCoordinates && Number.isFinite(result.map.accuracyRadiusKm)) mapNotes.push(t("mapAccuracy", { km: formatNumber(result.map.accuracyRadiusKm, 0) }));
  if (hasCoordinates && Number.isFinite(result.distanceFromViewerKm)) mapNotes.push(t("mapDistance", { km: formatNumber(result.distanceFromViewerKm, 0) }));
  setText("mapNote", mapNotes.join(" · "));
  if (result.dns?.records?.length) {
    document.getElementById("dnsPanel").hidden = false;
    renderDnsRecords(document.getElementById("dnsRecords"), result.dns.records);
  } else {
    document.getElementById("dnsPanel").hidden = true;
  }
  lookupResults.hidden = false;
  if (!worldMapPromise) worldMapPromise = createWorldMap(document.getElementById("worldMap"));
  worldMapPromise.then((map) => map.update(hasCoordinates ? {
    latitude: result.map.latitude,
    longitude: result.map.longitude,
    accuracyKm: result.map.accuracyRadiusKm,
  } : null)).catch(() => setText("mapNote", t("mapUnavailable")));
}

async function performLookup(query) {
  lookupButton.disabled = true;
  myIpButton.disabled = true;
  latestLookupResult = null;
  lookupResults.hidden = true;
  lookupStatus = { key: "lookupLoading", params: {} };
  renderStaticStatus(lookupStatusElement, lookupStatus);
  try {
    const result = await lookupIpOrDomain(query);
    renderLookupResult(result);
    lookupStatus = { key: "", params: {} };
    setStatus(lookupStatusElement, "");
  } catch (error) {
    lookupStatus = { key: error instanceof ApiError ? "lookupError" : "lookupError", params: {} };
    renderStaticStatus(lookupStatusElement, lookupStatus, "error");
  } finally {
    lookupButton.disabled = false;
    myIpButton.disabled = false;
  }
}

function renderStaticStatus(element, status, state = "") {
  if (!element) return;
  element.dataset.state = state;
  element.textContent = status.key ? t(status.key, status.params) : "";
}

lookupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = lookupInput.value.trim();
  if (query) performLookup(query);
});
myIpButton.addEventListener("click", () => performLookup("me"));

function renderMiniResults(container, entries) {
  container.replaceChildren();
  for (const [label, value, note = ""] of entries) {
    const item = document.createElement("div");
    item.className = "mini-result";
    const name = document.createElement("span");
    name.textContent = label;
    const result = document.createElement("strong");
    result.textContent = valueOr(value);
    item.append(name, result);
    if (note) {
      const detail = document.createElement("small");
      detail.textContent = note;
      item.append(detail);
    }
    container.append(item);
  }
  container.hidden = false;
}

function renderLatencyChart(container, probes = []) {
  container.replaceChildren();
  container.hidden = false;
  const namespace = "http://www.w3.org/2000/svg";
  const width = 680;
  const height = 220;
  const margin = { left: 48, right: 12, top: 16, bottom: 32 };
  const chartWidth = width - margin.left - margin.right;
  const chartHeight = height - margin.top - margin.bottom;
  const samples = probes.map((probe, index) => ({
    attempt: probe.attempt || index + 1,
    latencyMs: Number.isFinite(probe.latencyMs) ? probe.latencyMs : null,
  }));
  const values = samples.map((sample) => sample.latencyMs).filter(Number.isFinite);
  const maxValue = Math.max(50, Math.ceil(Math.max(...values, 0) / 25) * 25);
  const svg = document.createElementNS(namespace, "svg");
  svg.classList.add("latency-chart");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("chartTitle"));
  const make = (name, attributes, text = "") => {
    const node = document.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text) node.textContent = text;
    return node;
  };
  const yFor = (value) => margin.top + chartHeight - (value / maxValue) * chartHeight;
  const xFor = (index) => margin.left + (samples.length < 2 ? chartWidth / 2 : (index / (samples.length - 1)) * chartWidth);

  for (const tick of [0, maxValue / 2, maxValue]) {
    const y = yFor(tick);
    svg.append(make("line", { x1: margin.left, y1: y, x2: width - margin.right, y2: y, class: "chart-grid" }));
    svg.append(make("text", { x: margin.left - 8, y: y + 3, class: "chart-axis-label", "text-anchor": "end" }, formatNumber(tick, 0)));
  }
  const labels = samples.length ? [0, Math.floor((samples.length - 1) / 2), samples.length - 1] : [];
  for (const index of [...new Set(labels)]) {
    svg.append(make("text", { x: xFor(index), y: height - 8, class: "chart-axis-label", "text-anchor": "middle" }, String(samples[index].attempt)));
  }
  let segment = [];
  const flushSegment = () => {
    if (segment.length > 1) {
      const path = segment.map(({ x, y }, index) => `${index ? "L" : "M"} ${x} ${y}`).join(" ");
      svg.append(make("path", { d: path, class: "chart-line" }));
    }
    segment = [];
  };
  samples.forEach((sample, index) => {
    const x = xFor(index);
    if (sample.latencyMs === null) {
      flushSegment();
      const y = margin.top + 10;
      svg.append(make("line", { x1: x - 4, y1: y - 4, x2: x + 4, y2: y + 4, class: "chart-miss" }));
      svg.append(make("line", { x1: x + 4, y1: y - 4, x2: x - 4, y2: y + 4, class: "chart-miss" }));
      return;
    }
    const y = yFor(sample.latencyMs);
    segment.push({ x, y });
    svg.append(make("circle", { cx: x, cy: y, r: 3.5, class: "chart-dot" }));
  });
  flushSegment();
  const axis = document.createElement("div");
  axis.className = "chart-caption";
  axis.textContent = `${t("chartProbeAxis")} · ${t("chartLatencyAxis")}`;
  container.append(svg, axis);
}

function renderSpeedBars(container, speed) {
  container.replaceChildren();
  container.hidden = false;
  const title = document.createElement("p");
  title.className = "speed-chart-title";
  title.textContent = t("speedChartTitle");
  container.append(title);
  const peak = Math.max(speed.downloadMbps || 0, speed.uploadMbps || 0, 0.1);
  for (const [key, value, kind] of [["speedDownload", speed.downloadMbps, "download"], ["speedUpload", speed.uploadMbps, "upload"]]) {
    const row = document.createElement("div");
    row.className = `speed-bar-row ${kind}`;
    const label = document.createElement("span");
    label.textContent = t(key);
    const track = document.createElement("div");
    track.className = "speed-bar-track";
    track.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.style.setProperty("--bar-width", `${Math.max(2, Math.min(100, (value / peak) * 100))}%`);
    track.append(fill);
    const rate = document.createElement("strong");
    rate.textContent = `${formatNumber(value)} Mbps`;
    row.append(label, track, rate);
    container.append(row);
  }
}

function stabilityLabel(value) {
  const key = ({ stable: "valueStable", moderate: "valueModerate", unstable: "valueUnstable" })[value];
  return key ? t(key) : t("valueUnknown");
}

function renderDiagnostics(data) {
  const route = data.routeIpVersion === "IPv6" ? t("ipv6Observed") : data.routeIpVersion === "IPv4" ? t("ipv4Observed") : t("valueUnknown");
  renderMiniResults(document.getElementById("diagnosticsResults"), [
    [t("diagnosticsLatency"), data.latencyMs === null ? null : `${formatNumber(data.latencyMs, 0)} ms`, t("diagnosticsDescription")],
    [t("diagnosticsJitter"), data.jitterMs === null ? null : `${formatNumber(data.jitterMs, 0)} ms`],
    [t("diagnosticsLoss"), `${formatNumber(data.packetLossPercent, 0)}%`, t("diagnosticsLossNote")],
    [t("diagnosticsStability"), stabilityLabel(data.stability), t("valueApproximate")],
    [t("diagnosticsRoute"), route, data.routeIpVersion],
    [t("diagnosticsEdgeRtt"), data.cloudflareRttMs === null ? null : `${formatNumber(data.cloudflareRttMs, 0)} ms`],
    [t("diagnosticsType"), formatConnectionType(getConnectionInfo().type)],
    [`${t("resultASN")} / ${t("resultISP")}`, data.connectionOrganization],
  ]);
  renderLatencyChart(document.getElementById("diagnosticsChart"), data.probeSamples);
}

function renderSpeedResults(speed, diagnostics) {
  renderMiniResults(document.getElementById("speedResults"), [
    [t("speedDownload"), `${formatNumber(speed.downloadMbps)} Mbps`],
    [t("speedUpload"), `${formatNumber(speed.uploadMbps)} Mbps`],
    [t("diagnosticsLatency"), diagnostics.latencyMs === null ? null : `${formatNumber(diagnostics.latencyMs, 0)} ms`],
    [t("diagnosticsJitter"), diagnostics.jitterMs === null ? null : `${formatNumber(diagnostics.jitterMs, 0)} ms`],
    [t("diagnosticsLoss"), `${formatNumber(diagnostics.packetLossPercent, 0)}%`, t("diagnosticsLossNote")],
    [t("speedElapsed"), `${formatNumber(speed.durationMs / 1000, 1)} s`],
  ]);
  renderSpeedBars(document.getElementById("speedChart"), speed);
  renderLatencyChart(document.getElementById("speedLatencyChart"), diagnostics.probeSamples);
}

diagnosticsButton.addEventListener("click", async () => {
  diagnosticsButton.disabled = true;
  const results = document.getElementById("diagnosticsResults");
  results.hidden = true;
  document.getElementById("diagnosticsChart").hidden = true;
  latestDiagnostics = null;
  diagnosticsStatus = { key: "diagnosticsRunning", params: {} };
  renderStaticStatus(document.getElementById("diagnosticsStatus"), diagnosticsStatus);
  try {
    const data = await runNetworkDiagnostics((done, total) => {
      diagnosticsStatus = { key: "diagnosticsRunning", params: {} };
      document.getElementById("diagnosticsStatus").textContent = `${t("diagnosticsRunning")} ${formatNumber(done, 0)}/${formatNumber(total, 0)}`;
    });
    latestDiagnostics = data;
    renderDiagnostics(data);
    diagnosticsStatus = { key: "diagnosticsSuccess", params: {} };
    renderStaticStatus(document.getElementById("diagnosticsStatus"), diagnosticsStatus, "success");
  } catch {
    diagnosticsStatus = { key: "dnsError", params: {} };
    renderStaticStatus(document.getElementById("diagnosticsStatus"), diagnosticsStatus, "error");
  } finally {
    diagnosticsButton.disabled = false;
  }
});

dnsButton.addEventListener("click", async () => {
  const domain = lookupInput.value.trim();
  const results = document.getElementById("dnsToolResults");
  dnsButton.disabled = true;
  results.hidden = true;
  latestDnsRecords = null;
  dnsStatus = { key: "dnsRunning", params: {} };
  renderStaticStatus(document.getElementById("dnsToolStatus"), dnsStatus);
  try {
    const data = await checkDns(domain);
    latestDnsRecords = data.records;
    renderDnsRecords(results, data.records);
    dnsStatus = { key: "dnsComplete", params: {} };
    renderStaticStatus(document.getElementById("dnsToolStatus"), dnsStatus, "success");
  } catch {
    dnsStatus = { key: "dnsError", params: {} };
    renderStaticStatus(document.getElementById("dnsToolStatus"), dnsStatus, "error");
  } finally {
    dnsButton.disabled = false;
  }
});

speedButton.addEventListener("click", async () => {
  const results = document.getElementById("speedResults");
  speedButton.disabled = true;
  results.hidden = true;
  document.getElementById("speedChart").hidden = true;
  document.getElementById("speedLatencyChart").hidden = true;
  latestSpeedResult = null;
  speedStatus = { key: "speedDownloadRunning", params: {} };
  renderStaticStatus(document.getElementById("speedStatus"), speedStatus);
  try {
    const [speed, diagnostics] = await Promise.all([
      runSpeedTest((step) => {
        speedStatus = { key: step === "upload" ? "speedUploadRunning" : "speedDownloadRunning", params: {} };
        renderStaticStatus(document.getElementById("speedStatus"), speedStatus);
      }),
      runNetworkDiagnostics(),
    ]);
    latestSpeedResult = { speed, diagnostics };
    renderSpeedResults(speed, diagnostics);
    speedStatus = { key: "speedComplete", params: {} };
    renderStaticStatus(document.getElementById("speedStatus"), speedStatus, "success");
  } catch {
    speedStatus = { key: "speedError", params: {} };
    renderStaticStatus(document.getElementById("speedStatus"), speedStatus, "error");
  } finally {
    speedButton.disabled = false;
  }
});

function getConnectionInfo() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return {
    type: connection?.type || "unavailable",
    effectiveType: connection?.effectiveType || "unavailable",
    downlink: Number.isFinite(connection?.downlink) ? connection.downlink : null,
    rtt: Number.isFinite(connection?.rtt) ? connection.rtt : null,
    saveData: typeof connection?.saveData === "boolean" ? connection.saveData : null,
  };
}

async function measureLatency() {
  const samples = [];
  for (let index = 0; index < 3; index += 1) {
    const started = performance.now();
    try {
      const response = await fetch(`/api/ping?probe=${Date.now()}-${index}`, { cache: "no-store", signal: AbortSignal.timeout(2500) });
      if (response.status === 204) samples.push(Math.round(performance.now() - started));
    } catch { /* Continue with available observations. */ }
  }
  const ordered = [...samples].sort((a, b) => a - b);
  return {
    measuredPingMs: ordered.length ? ordered[Math.floor(ordered.length / 2)] : null,
    pingSpreadMs: ordered.length > 1 ? ordered[ordered.length - 1] - ordered[0] : null,
    pingSamples: ordered.length,
  };
}

function getPreciseLocation() {
  if (!includePreciseLocation.checked || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
    () => resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
  ));
}

function addReportMetric(label, value, note = "", wide = false) {
  reportCards.append(metricCard(label, value, note, wide));
}

function renderReport(data) {
  reportCards.replaceChildren();
  const location = [data.location?.city, data.location?.region, countryName(data.location?.country, data.location?.countryCode)]
    .filter((part) => part && part !== t("valueUnavailable")).join(", ");
  const network = data.connection || {};
  const assessment = data.ipAssessment || {};
  const transport = data.transport || {};
  const gps = data.preciseLocation;
  addReportMetric(t("labels.publicIp"), data.ip, t("notes.publicIp"), true);
  addReportMetric(t("labels.ipVersion"), assessment.version);
  addReportMetric(t("labels.ipStability"), t("values.stabilityUnknown"), t("notes.ipStability"));
  addReportMetric(t("labels.vpnHint"), assessment.vpnHint || t("values.unknown"), assessment.vpnBasis || t("notes.vpnBasis"), true);
  addReportMetric(t("labels.estimatedLocation"), location, valueOr(data.location?.timezone, t("notes.timezoneUnavailable")), true);
  addReportMetric(t("labels.preciseGps"), gps ? `${formatNumber(gps.latitude, 5)}, ${formatNumber(gps.longitude, 5)}` : t("values.notShared"), gps ? t("notes.gpsAccuracy", { meters: formatNumber(Math.round(gps.accuracy), 0) }) : t("notes.gpsUnavailable"), true);
  addReportMetric(t("labels.networkOrganization"), data.provider?.organization, data.provider?.asn ? `AS${data.provider.asn}` : "");
  addReportMetric(t("labels.connectionType"), formatConnectionType(network.type), t("notes.browserReported"));
  addReportMetric(t("labels.effectiveType"), network.effectiveType, t("notes.qualityEstimate"));
  addReportMetric(t("labels.downlink"), Number.isFinite(network.downlink) ? `${formatNumber(network.downlink)} Mbps` : null, t("notes.browserEstimate"));
  addReportMetric(t("labels.browserRtt"), Number.isFinite(network.rtt) ? `${formatNumber(network.rtt, 0)} ms` : null, t("notes.browserEstimate"));
  addReportMetric(t("labels.livePing"), Number.isFinite(network.measuredPingMs) ? `${formatNumber(network.measuredPingMs, 0)} ms` : null, t("notes.pingMedian", { count: network.pingSamples ?? 0 }));
  addReportMetric(t("labels.pingSpread"), Number.isFinite(network.pingSpreadMs) ? `${formatNumber(network.pingSpreadMs, 0)} ms` : null, t("notes.pingSpread"));
  addReportMetric(t("resultProxy"), localizedSignal(assessment.proxy));
  addReportMetric(t("resultTor"), localizedSignal(assessment.tor));
  addReportMetric(t("resultHosting"), localizedSignal(assessment.hosting));
  addReportMetric(t("resultThreat"), assessment.threat);
  addReportMetric(t("labels.cloudflareRtt"), Number.isFinite(transport.edgeRttMs) ? `${formatNumber(transport.edgeRttMs, 0)} ms` : null, t("notes.clientToEdge"));
  addReportMetric(t("labels.webProtocol"), transport.protocol);
  addReportMetric(t("labels.tlsVersion"), transport.tlsVersion);
  addReportMetric(t("labels.cloudflareEdge"), transport.colo, t("notes.edgeServing"));

  const sent = ["widget_sent", "text_sent"].includes(data.telegram);
  delivery.dataset.state = sent ? "sent" : "";
  const deliveryKey = ({ widget_sent: "widgetSent", text_sent: "textSent", not_configured: "notConfigured", failed: "failed" })[data.telegram] || "unknown";
  setText("deliveryLabel", t(`delivery.${deliveryKey}`));
  setText("timestamp", new Date().toLocaleString(LANGUAGES[language].locale, { dateStyle: "medium", timeStyle: "short" }));
  report.hidden = false;
  report.classList.add("visible");
}

function reportText(data) {
  return [
    t("reportText.title"), `${t("reportText.publicIp")}: ${data.ip}`,
    `${t("reportText.ipVersion")}: ${valueOr(data.ipAssessment?.version, t("values.unknown"))}`,
    `${t("reportText.estimatedLocation")}: ${[data.location?.city, data.location?.region, data.location?.country].filter(Boolean).join(", ")}`,
    `${t("reportText.networkOrganization")}: ${valueOr(data.provider?.organization)}`,
    `${t("reportText.asn")}: ${valueOr(data.provider?.asn)}`,
    `${t("reportText.timezone")}: ${valueOr(data.location?.timezone)}`,
    `${t("reportText.connectionType")}: ${formatConnectionType(data.connection?.type)}`,
    `${t("reportText.protocol")}: ${valueOr(data.transport?.protocol)}`,
  ].join("\n");
}

shareButton.addEventListener("click", async () => {
  shareButton.disabled = true;
  report.hidden = true;
  shareStatus = { key: includePreciseLocation.checked ? "reportShareLocation" : "reportShareRunning", params: {} };
  renderStaticStatus(document.getElementById("shareStatus"), shareStatus);
  try {
    const [preciseLocation, latency] = await Promise.all([getPreciseLocation(), measureLatency()]);
    const response = await fetch("/api/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consent: true, connection: { ...getConnectionInfo(), ...latency }, preciseLocation }),
    });
    if (!response.ok) throw new Error("Request failed");
    latestReport = await response.json();
    renderReport(latestReport);
    const key = ({ widget_sent: "reportShareSuccess", text_sent: "reportShareTextSuccess", not_configured: "reportShareNoBot", failed: "reportShareFailed" })[latestReport.telegram] || "reportShareNoBot";
    shareStatus = { key, params: {} };
    renderStaticStatus(document.getElementById("shareStatus"), shareStatus, latestReport.telegram === "failed" ? "error" : "success");
  } catch {
    shareStatus = { key: "reportShareError", params: {} };
    renderStaticStatus(document.getElementById("shareStatus"), shareStatus, "error");
  } finally {
    shareButton.disabled = false;
  }
});

document.getElementById("copy").addEventListener("click", async () => {
  if (!latestReport) return;
  try {
    await navigator.clipboard.writeText(reportText(latestReport));
    shareStatus = { key: "status.copied", params: {} };
    renderStaticStatus(document.getElementById("shareStatus"), shareStatus, "success");
  } catch {
    shareStatus = { key: "status.clipboardFailed", params: {} };
    renderStaticStatus(document.getElementById("shareStatus"), shareStatus, "error");
  }
});

document.getElementById("download").addEventListener("click", () => {
  if (!latestReport) return;
  const file = new Blob([JSON.stringify(latestReport, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "connection-report.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

applyLanguage(detectLanguage());
