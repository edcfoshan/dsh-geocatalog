/** 插件客户端入口：注册侧栏图标与主面板 */
import { h } from './jsx.js';
import { CatalogIcon } from './ui.jsx';
import { GeoCatalogPanel, PANEL_ID } from './Panel.jsx';

export const inject = ['slots'];

export function apply(ctx) {
  const offs = [];

  offs.push(
    ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => '地理目录' },
      () => h(CatalogIcon, { size: 18 }),
    ),
  );

  offs.push(
    ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(GeoCatalogPanel)),
  );

  ctx.effect(() => () => {
    for (const off of offs) {
      try {
        if (typeof off === 'function') off();
      } catch {
        /* ignore */
      }
    }
    // 清理 Leaflet 注入的资源
    document.querySelectorAll('[data-geocat]').forEach((el) => el.remove());
    if (window.__geocatMap) {
      try {
        window.__geocatMap.remove();
      } catch {
        /* ignore */
      }
      window.__geocatMap = null;
    }
  });
}