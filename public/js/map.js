const WORLD_DATA_URL = "/data/world-countries.geojson";

export async function createWorldMap(canvas) {
  const context = canvas.getContext("2d");
  if (!context) return { update() {}, clear() {}, destroy() {} };
  let world = null;
  let marker = null;
  let currentSize = { width: 0, height: 0, scale: 1 };

  try {
    const response = await fetch(WORLD_DATA_URL, { cache: "force-cache" });
    if (response.ok) world = await response.json();
  } catch {
    // Keep the map shell usable even if local map data cannot be loaded.
  }

  function project(longitude, latitude) {
    const { width, height } = currentSize;
    const padding = Math.max(12, Math.min(24, width * 0.025));
    const innerWidth = width - padding * 2;
    const innerHeight = height - padding * 2;
    return [
      padding + ((longitude + 180) / 360) * innerWidth,
      padding + ((90 - latitude) / 180) * innerHeight,
    ];
  }

  function drawGrid() {
    const { width, height } = currentSize;
    context.strokeStyle = "#789aaa38";
    context.lineWidth = 1;
    for (let longitude = -150; longitude <= 180; longitude += 30) {
      const [x1, y1] = project(longitude, -80);
      const [x2, y2] = project(longitude, 80);
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
    }
    for (let latitude = -60; latitude <= 60; latitude += 30) {
      const [x1, y1] = project(-180, latitude);
      const [x2, y2] = project(180, latitude);
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
    }
    context.strokeStyle = "#7397ac66";
    context.strokeRect(4, 4, width - 8, height - 8);
  }

  function drawLand() {
    if (!world?.features) return;
    context.fillStyle = "#d2e1e4";
    context.strokeStyle = "#8ba8ae";
    context.lineWidth = 0.7;
    for (const feature of world.features) {
      const geometry = feature.geometry;
      if (!geometry || !["Polygon", "MultiPolygon"].includes(geometry.type)) continue;
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      for (const polygon of polygons) {
        context.beginPath();
        for (const ring of polygon) {
          if (!ring.length) continue;
          const [startX, startY] = project(ring[0][0], ring[0][1]);
          context.moveTo(startX, startY);
          for (let index = 1; index < ring.length; index += 1) {
            const [x, y] = project(ring[index][0], ring[index][1]);
            context.lineTo(x, y);
          }
          context.closePath();
        }
        context.fill("evenodd");
        context.stroke();
      }
    }
  }

  function drawMarker() {
    if (!marker || !Number.isFinite(marker.latitude) || !Number.isFinite(marker.longitude)) return;
    const [x, y] = project(marker.longitude, marker.latitude);
    const accuracyKm = Number.isFinite(marker.accuracyKm) ? marker.accuracyKm : null;
    const radius = accuracyKm === null ? 12 : Math.max(7, Math.min(38, (accuracyKm / 40075) * currentSize.width));
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = "#ff63761c";
    context.fill();
    context.strokeStyle = "#ff637699";
    context.lineWidth = 1;
    context.stroke();
    context.beginPath();
    context.arc(x, y, radius + 8, 0, Math.PI * 2);
    context.strokeStyle = "#ff637644";
    context.stroke();
    context.beginPath();
    context.arc(x, y, Math.max(3, radius * 0.28), 0, Math.PI * 2);
    context.fillStyle = "#ff6376";
    context.shadowColor = "#ff6376bb";
    context.shadowBlur = 18;
    context.fill();
    context.shadowBlur = 0;
    context.beginPath();
    context.arc(x, y, 3, 0, Math.PI * 2);
    context.fillStyle = "#fff";
    context.fill();
  }

  function render() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(bounds.width * scale);
    canvas.height = Math.round(bounds.height * scale);
    currentSize = { width: bounds.width, height: bounds.height, scale };
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const gradient = context.createLinearGradient(0, 0, bounds.width, bounds.height);
    gradient.addColorStop(0, "#eaf4f7");
    gradient.addColorStop(1, "#dcebf0");
    context.fillStyle = gradient;
    context.fillRect(0, 0, bounds.width, bounds.height);
    drawGrid();
    drawLand();
    drawMarker();
  }

  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(render) : null;
  if (resizeObserver) resizeObserver.observe(canvas);
  else window.addEventListener("resize", render);
  render();

  return {
    update(nextMarker) {
      marker = nextMarker;
      render();
    },
    clear() {
      marker = null;
      render();
    },
    destroy() {
      if (resizeObserver) resizeObserver.disconnect();
      else window.removeEventListener("resize", render);
    },
  };
}
