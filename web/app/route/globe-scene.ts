// 計算球面航線、相機視角與飛機動畫，並處理拖曳及重設。

import { animate } from "motion";
import { airports, routeCode, type Route } from "../../lib/route";
import { createGlobeSurface, type GlobeView, type GlobeViewport, type Vector } from "./globe-surface";

const radians = Math.PI / 180;
const flightDuration = 2_800;
const arrivalDuration = 640;
const routeColor = "#8bf6dc";
let introducedRoute: string | undefined;

function point(latitude: number, longitude: number): Vector {
  return [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude)];
}

const planeShape = "M11 0 L7 2 L1 2.3 L-3 8 L-5 8 L-3 2.4 L-7 2.6 L-9 4 L-11 4 L-9 0 L-11 -4 L-9 -4 L-7 -2.6 L-3 -2.4 L-5 -8 L-3 -8 L1 -2.3 L7 -2 Z";

function dot(a: Vector, b: Vector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// 從經緯度建立東、北及朝向三個相機座標方向。
function camera(latitude: number, longitude: number): GlobeView {
  return {
    east: [-Math.sin(longitude), 0, Math.cos(longitude)],
    north: [-Math.sin(latitude) * Math.cos(longitude), Math.cos(latitude), -Math.sin(latitude) * Math.sin(longitude)],
    forward: point(latitude, longitude),
  };
}

// 把球面座標投影到畫布，並判斷是否在可見的半球上。
function project(position: Vector, view: GlobeView, { x, y, radius }: GlobeViewport) {
  return {
    x: x + dot(position, view.east) * radius,
    y: y - dot(position, view.north) * radius,
    visible: dot(position, view.forward) > 0.015,
  };
}

// 由兩端經緯度計算航線與預設視角，弧線高度隨距離調整。
function routeGeometry(route: Route) {
  const from = airports[route.origin];
  const to = airports[route.destination];
  const start = point(from.latitude * radians, from.longitude * radians);
  const finish = point(to.latitude * radians, to.longitude * radians);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(start, finish))));
  const arc = Math.sin(angle);
  const arcBend = Math.min(.12, angle * .38);
  // 以球面兩端的中點定視角，跨越換日線時也能顯示較短的航線。
  const middle: Vector = [start[0] + finish[0], start[1] + finish[1], start[2] + finish[2]];
  const home = {
    latitude: Math.atan2(middle[1], Math.hypot(middle[0], middle[2])),
    longitude: Math.atan2(middle[2], middle[0]),
  };
  const view = camera(home.latitude, home.longitude);
  const eastward = dot(finish, view.east) > dot(start, view.east);
  const markers = [[route.origin, start, eastward ? -1 : 1], [route.destination, finish, eastward ? 1 : -1]] as const;

  return {
    home,
    markers,
    destination: route.destination,
    point(progress: number): Vector {
      const startWeight = Math.sin(angle * (1 - progress)) / arc;
      const finishWeight = Math.sin(angle * progress) / arc;
      // 統一向北彎曲，讓交換去回方向時仍沿同一條弧線。
      const bend = Math.sin(Math.PI * progress) * arcBend;
      return [
        start[0] * startWeight + finish[0] * finishWeight + view.north[0] * bend,
        start[1] * startWeight + finish[1] * finishWeight + view.north[1] * bend,
        start[2] * startWeight + finish[2] * finishWeight + view.north[2] * bend,
      ];
    },
  };
}

// 在透明畫布上疊繪航線、端點、標籤及飛機。
function paintRoute(
  ctx: CanvasRenderingContext2D, view: GlobeView, viewport: GlobeViewport,
  geometry: ReturnType<typeof routeGeometry>, progress: number, arrival: number, plane: Path2D,
) {
  const routePoint = geometry.point;
  const compact = viewport.radius < 155;
  ctx.setTransform(viewport.scale, 0, 0, viewport.scale, 0, 0);
  ctx.clearRect(0, 0, viewport.width / viewport.scale, viewport.height / viewport.scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = routeColor;
  ctx.lineWidth = compact ? 2 : 2.6;
  ctx.shadowColor = "#56ffe2";
  ctx.shadowBlur = 11;
  ctx.beginPath();
  let open = false;
  const slices = Math.max(1, Math.ceil(progress * 42));
  for (let step = 0; step <= slices; step++) {
    const projected = project(routePoint(progress * step / slices), view, viewport);
    if (projected.visible) {
      if (open) ctx.lineTo(projected.x, projected.y);
      else ctx.moveTo(projected.x, projected.y);
    }
    open = projected.visible;
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  for (const [code, position, direction] of geometry.markers) {
    const marker = project(position, view, viewport);
    if (!marker.visible) continue;
    if (code === geometry.destination && arrival >= 0 && arrival < 1) {
      ctx.strokeStyle = `rgba(144, 255, 227, ${.74 * (1 - arrival)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 6 + arrival * 20, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#a6f9e5";
    ctx.strokeStyle = "#152644";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, compact ? 3.5 : 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const gap = compact ? 13 : 18;
    const width = compact ? 33 : 39;
    const height = compact ? 20 : 23;
    const labelPosition = marker.x + (direction < 0 ? -gap - width : gap);
    const x = Math.max(3, Math.min(labelPosition, viewport.width / viewport.scale - width - 3));
    const y = marker.y - height / 2 + (direction < 0 ? 9 : -9);
    ctx.beginPath();
    ctx.moveTo(marker.x + direction * 5, marker.y);
    ctx.lineTo(direction < 0 ? x + width : x, y + height / 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#a2f9e58f";
    ctx.stroke();
    ctx.fillStyle = "#0e1c38ed";
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 6);
    ctx.fill();
    ctx.strokeStyle = "#a1edd068";
    ctx.stroke();
    ctx.fillStyle = "#ecfff9";
    ctx.font = `650 ${compact ? 10 : 11}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(code, x + width / 2, y + height / 2 + .4);
  }

  if (progress < 1) {
    const here = project(routePoint(progress), view, viewport);
    if (here.visible) {
      const before = project(routePoint(Math.max(0, progress - .012)), view, viewport);
      const after = project(routePoint(Math.min(1, progress + .012)), view, viewport);
      ctx.save();
      ctx.translate(here.x, here.y);
      ctx.rotate(Math.atan2(after.y - before.y, after.x - before.x));
      if (compact) ctx.scale(.78, .78);
      ctx.fillStyle = "#f4fff9";
      ctx.strokeStyle = "#142341";
      ctx.lineWidth = 1.3;
      ctx.shadowBlur = 10;
      ctx.shadowColor = routeColor;
      ctx.stroke(plane);
      ctx.fill(plane);
      ctx.restore();
    }
  }
}

export function mountGlobe(
  surface: HTMLCanvasElement, overlay: HTMLCanvasElement,
  initialRoute: Route, ready: () => void, unavailable: () => void,
) {
  const gl = surface.getContext("webgl", { alpha: true, premultipliedAlpha: false, antialias: false });
  const ctx = overlay.getContext("2d");
  if (!gl || !ctx || typeof ctx.roundRect !== "function") return null;

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const image = new Image();
  const plane = new Path2D(planeShape);
  let renderer: ReturnType<typeof createGlobeSurface> | undefined;
  let frame = 0;
  let destroyed = false;
  let since: number | undefined;
  let progress = motion.matches ? 1 : 0;
  let arrival = -1;
  let running = !motion.matches;
  let dirty = true;
  let route = initialRoute;
  let geometry = routeGeometry(route);
  let { latitude, longitude } = geometry.home;
  let cameraMotion: ReturnType<typeof animate> | undefined;
  let viewport: GlobeViewport | undefined;
  let gesture: { id: number; x: number; y: number; latitude: number; longitude: number; moving: boolean } | undefined;

  function requestDraw() {
    if (!frame && renderer && !destroyed) frame = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    frame = 0;
    if (!viewport || destroyed) return;
    if (running) {
      since ??= now;
      const elapsed = now - since;
      const time = Math.min(1, elapsed / flightDuration);
      progress = time * time * (3 - 2 * time);
      arrival = elapsed >= flightDuration ? (elapsed - flightDuration) / arrivalDuration : -1;
      if (arrival >= 1) running = false;
    }
    const view = camera(latitude, longitude);
    // 視角或大小變動才重繪地球底圖，飛行期間可以只更新航線層。
    if (dirty) {
      renderer?.draw(view, viewport);
      dirty = false;
    }
    paintRoute(ctx!, view, viewport, geometry, progress, arrival, plane);
    if (running) requestDraw();
  }

  // 以畫布顯示尺寸換算實際像素，限制像素倍率來控制繪製負擔。
  function resize() {
    const cssWidth = overlay.clientWidth;
    const cssHeight = overlay.clientHeight;
    if (!cssWidth || !cssHeight) return;
    const scale = Math.min(devicePixelRatio || 1, 1.75);
    const width = Math.round(cssWidth * scale);
    const height = Math.round(cssHeight * scale);
    if (viewport?.width === width && viewport.height === height && viewport.scale === scale) return;
    surface.width = overlay.width = width;
    surface.height = overlay.height = height;
    viewport = {
      width, height, scale,
      x: cssWidth * .5, y: cssHeight * .5,
      radius: Math.min(cssWidth, cssHeight) * .437,
    };
    dirty = true;
    requestDraw();
  }

  function beginDrag(event: PointerEvent) {
    if (!renderer || gesture || !event.isPrimary || event.button !== 0) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, latitude, longitude, moving: false };
  }

  function drag(event: PointerEvent) {
    if (!viewport || !gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    // 觸控以垂直移動為主時保留頁面捲動。確認拖曳後才接管指標並停止飛行。
    if (!gesture.moving) {
      if (Math.hypot(dx, dy) < 4) return;
      if (event.pointerType === "touch" && Math.abs(dy) > Math.abs(dx)) {
        gesture = undefined;
        return;
      }
      gesture.moving = true;
      cameraMotion?.stop();
      cameraMotion = undefined;
      gesture.latitude = latitude;
      gesture.longitude = longitude;
      overlay.setPointerCapture(event.pointerId);
      overlay.dataset.dragging = "true";
      running = false;
      arrival = -1;
    }
    const gain = .96 / viewport.radius;
    longitude = (gesture.longitude - dx * gain) % (Math.PI * 2);
    latitude = Math.max(-1.42, Math.min(1.42, gesture.latitude + dy * gain));
    dirty = true;
    requestDraw();
  }

  function endDrag(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    gesture = undefined;
    delete overlay.dataset.dragging;
  }

  function leave(event: PointerEvent) {
    if (!gesture?.moving) endDrag(event);
  }

  function cancelGesture() {
    if (gesture && overlay.hasPointerCapture(gesture.id)) overlay.releasePointerCapture(gesture.id);
    gesture = undefined;
    delete overlay.dataset.dragging;
  }

  // 沿經度較短的一側移到航線，減少動態效果時直接套用目標視角。
  function moveToRoute() {
    cameraMotion?.stop();
    cameraMotion = undefined;
    const home = geometry.home;
    const fromLatitude = latitude;
    const fromLongitude = longitude;
    const delta = Math.atan2(Math.sin(home.longitude - longitude), Math.cos(home.longitude - longitude));
    function move(progress: number) {
      latitude = fromLatitude + (home.latitude - fromLatitude) * progress;
      longitude = fromLongitude + delta * progress;
      dirty = true;
      requestDraw();
    }
    if (motion.matches || !renderer) move(1);
    else {
      cameraMotion = animate(0, 1, {
        type: "spring", duration: .5, bounce: 0,
        onUpdate: move, onComplete: () => { cameraMotion = undefined; },
      });
    }
  }

  function startFlight() {
    since = undefined;
    running = !motion.matches;
    progress = running ? 0 : 1;
    arrival = -1;
    requestDraw();
  }

  // 航線變更時結束原手勢，更新弧線並重新開始飛行示意。
  function setRoute(next: Route) {
    if (next.origin === route.origin && next.destination === route.destination) return;
    route = next;
    geometry = routeGeometry(next);
    cancelGesture();
    moveToRoute();
    if (renderer) introducedRoute = routeCode(route);
    startFlight();
  }

  // 回到目前航線的預設視角，完整顯示弧線。
  function reset() {
    cancelGesture();
    running = false;
    progress = 1;
    arrival = -1;
    moveToRoute();
    requestDraw();
  }

  function reduceMotion() {
    if (!motion.matches) return;
    running = false;
    progress = 1;
    arrival = -1;
    if (cameraMotion) moveToRoute();
    requestDraw();
  }

  // 材質或 WebGL 無法使用時，交由外層元件顯示靜態圖。
  function fail() {
    destroy();
    unavailable();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(overlay);
  overlay.addEventListener("pointerdown", beginDrag);
  overlay.addEventListener("pointermove", drag);
  overlay.addEventListener("pointerup", endDrag);
  overlay.addEventListener("pointercancel", endDrag);
  overlay.addEventListener("lostpointercapture", endDrag);
  overlay.addEventListener("pointerleave", leave);
  surface.addEventListener("webglcontextlost", fail);
  motion.addEventListener("change", reduceMotion);
  image.onerror = fail;
  image.onload = () => {
    if (destroyed) return;
    try {
      renderer = createGlobeSurface(gl, image);
      const code = routeCode(route);
      if (introducedRoute === code) {
        running = false;
        progress = 1;
      } else startFlight();
      introducedRoute = code;
      resize();
      requestDraw();
      ready();
    } catch {
      fail();
    }
  };
  image.src = "/blue-marble.webp";

  // 取消動畫並釋放觀察器、事件監聽及 WebGL 資源。
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelAnimationFrame(frame);
    cameraMotion?.stop();
    observer.disconnect();
    overlay.removeEventListener("pointerdown", beginDrag);
    overlay.removeEventListener("pointermove", drag);
    overlay.removeEventListener("pointerup", endDrag);
    overlay.removeEventListener("pointercancel", endDrag);
    overlay.removeEventListener("lostpointercapture", endDrag);
    overlay.removeEventListener("pointerleave", leave);
    if (gesture && overlay.hasPointerCapture(gesture.id)) overlay.releasePointerCapture(gesture.id);
    delete overlay.dataset.dragging;
    surface.removeEventListener("webglcontextlost", fail);
    motion.removeEventListener("change", reduceMotion);
    image.onload = image.onerror = null;
    renderer?.destroy();
  }

  return { setRoute, reset, destroy };
}
