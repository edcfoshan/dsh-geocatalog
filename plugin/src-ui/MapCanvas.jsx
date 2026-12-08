/** 地图画布：Leaflet，按图层树 Z 序渲染 */
import { useEffect, useRef, useState } from 'react';
import { h } from './jsx.js';
import { T } from './ui.jsx';
import { visibleLayers } from '../../src/client/core/layerTree.js';

const BASE = '/geocatalog';

let leafletPromise = null;

/** 按需加载 Leaflet（静态资源由 Host 的 /geocatalog/vendor 路由提供） */
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${BASE}/vendor/leaflet/leaflet.css`;
    css.dataset.geocat = '1';
    document.head.appendChild(css);
    const script = document.createElement('script');
    script.src = `${BASE}/vendor/leaflet/leaflet.js`;
    script.dataset.geocat = '1';
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet 未挂到 window')));
    script.onerror = () => reject(new Error('Leaflet 加载失败'));
    document.head.appendChild(script);
  });
  return leafletPromise;
}

const GEOM_COLOR = {
  Point: '#2f6fa8',
  MultiPoint: '#2f6fa8',
  LineString: '#2e7d5b',
  MultiLineString: '#2e7d5b',
  Polygon: '#b4762a',
  MultiPolygon: '#b4762a',
  None: '#8a97a3',
};

/** 1:N 比例尺分母（QGIS 状态栏用比例尺，不用 zoom level） */
export function scaleDenominator(zoom, lat) {
  const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  return Math.round((metersPerPixel * 96) / 0.0254);
}

export function fmtScale(den) {
  if (!Number.isFinite(den) || den <= 0) return '—';
  if (den >= 1000000) return `1:${Math.round(den / 100000) / 10}M`;
  if (den >= 1000) return `1:${Math.round(den / 100) * 100}`;
  return `1:${Math.round(den)}`;
}

export function MapCanvas({ project, activeId, onCoord, onScale, onError }) {
  const hostRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef(new Map());
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState(null);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  useEffect(() => {
    let disposed = false;
    loadLeaflet()
      .then((L) => {
        if (disposed || !hostRef.current) return;
        const view = (project && project.mapView) || { center: [104, 34.5], zoom: 4 };
        const map = L.map(hostRef.current, {
          zoomControl: true,
          attributionControl: true,
          preferCanvas: true,
          worldCopyJump: true,
        }).setView(view.center || [104, 34.5], view.zoom || 4);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap',
        }).addTo(map);
        L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
        map.on('mousemove', (e) => onCoord && onCoord(e.latlng.lng, e.latlng.lat));
        map.on('mouseout', () => onCoord && onCoord(null, null));
        const pushScale = () => {
          const c = map.getCenter();
          onScale && onScale(scaleDenominator(map.getZoom(), c.lat));
        };
        map.on('zoomend moveend', pushScale);
        pushScale();
        mapRef.current = map;
        window.__geocatMap = map;
        setReady(true);
        setTimeout(() => map.invalidateSize(), 60);
      })
      .catch((e) => {
        setErr(e.message);
        onError && onError(e.message);
      });
    return () => {
      disposed = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        window.__geocatMap = null;
      }
      setReady(false);
    };
  }, []);

  // 同步图层：Z 序 = 数组越靠前画得越靠上 → 逆序 addLayer
  useEffect(() => {
    const map = mapRef.current;
    const L = window.L;
    if (!map || !L || !ready) return;

    const ordered = visibleLayers(project.layers || []);
    const alive = new Set();

    for (const layer of [...ordered].reverse()) {
      alive.add(layer.id);
      const existing = layersRef.current.get(layer.id);
      if (existing) map.removeLayer(existing);
      const geo = layer.runtime && layer.runtime.geojson;
      if (!geo) continue;
      const isActive = activeRef.current === layer.id;
      const style = (f) => {
        const t = (f.geometry && f.geometry.type) || 'None';
        const color = GEOM_COLOR[t] || GEOM_COLOR.None;
        return {
          color,
          weight: isActive ? 2.4 : 1.6,
          opacity: isActive ? 1 : 0.8,
          fillColor: color,
          fillOpacity: t.includes('Polygon') ? 0.22 : 0.85,
          radius: 4.5,
        };
      };
      const gl = L.geoJSON(geo, {
        style,
        pointToLayer: (f, latlng) => L.circleMarker(latlng, style(f)),
        onEachFeature: (f, lyr) => {
          const props = f.properties || {};
          const keys = Object.keys(props).slice(0, 12);
          const html =
            `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(layer.name)}</div>` +
            keys
              .map(
                (k) =>
                  `<div style="display:flex;gap:8px;font-size:11px"><span style="color:#888;min-width:64px">${escapeHtml(k)}</span><span style="word-break:break-all">${escapeHtml(
                    props[k] === null || props[k] === undefined ? '—' : String(props[k]),
                  )}</span></div>`,
              )
              .join('');
          lyr.bindPopup(html, { maxWidth: 320 });
        },
      }).addTo(map);
      layersRef.current.set(layer.id, gl);
    }

    for (const [id, gl] of layersRef.current) {
      if (!alive.has(id)) {
        map.removeLayer(gl);
        layersRef.current.delete(id);
      }
    }
  }, [project.layers, ready]);

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 0, background: '#dfe7ee' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      {err && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: T.t2,
            fontSize: 12,
            background: T.bg2,
          }}
        >
          地图不可用：{err}
        </div>
      )}
    </div>
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** 缩放到图层 */
export function zoomToLayer(layer) {
  const map = window.__geocatMap;
  const L = window.L;
  const geo = layer && layer.runtime && layer.runtime.geojson;
  if (!map || !L || !geo) return false;
  try {
    const bounds = L.geoJSON(geo).getBounds();
    if (!bounds.isValid()) return false;
    map.fitBounds(bounds.pad(0.1), { maxZoom: 14 });
    return true;
  } catch {
    return false;
  }
}