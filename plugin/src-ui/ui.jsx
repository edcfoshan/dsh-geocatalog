/** 共享 UI 原语：主题 token、图标、按钮、面板头 */

import { h } from './jsx.js';

export const T = {
  bar: 'var(--dsw-alias-border-l1)',
  barStrong: 'var(--dsw-alias-border-l2)',
  bg0: 'var(--dsw-alias-bg-base)',
  bg1: 'var(--dsw-alias-bg-layer-1)',
  bg2: 'var(--dsw-alias-bg-layer-2)',
  overlay: 'var(--dsw-alias-bg-overlay)',
  t1: 'var(--dsw-alias-label-primary)',
  t2: 'var(--dsw-alias-label-secondary)',
  t3: 'var(--dsw-alias-label-tertiary)',
  accent: 'var(--dsw-alias-brand-primary)',
  err: 'var(--dsw-alias-state-error-primary)',
  ok: 'var(--dsw-alias-state-success-primary)',
  warn: 'var(--dsw-alias-state-warn-primary)',
};

/** 自绘图标（QGIS 默认图标主题是 CC BY-SA 3.0，为避免许可传染全部自绘） */
const ICONS = {
  addLayer: 'M12 5v14M5 12h14',
  browser: 'M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  zoomLayer: 'M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4',
  zoomFull: 'M3 3h6v2H5v4H3zM15 3h6v6h-2V5h-4zM3 15h2v4h4v2H3zM19 15h2v6h-6v-2h4z',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  props: 'M4 6h16M4 12h16M4 18h10',
  refresh: 'M20 12a8 8 0 11-2.3-5.6M20 4v4h-4',
  remove: 'M6 6l12 12M18 6L6 12',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  importFile: 'M12 3v12M8 11l4 4 4-4M4 19h16',
  table: 'M4 5h16v14H4zM4 10h16M10 10v9',
  meta: 'M6 3h9l3 3v15H6zM9 9h6M9 13h6M9 17h4',
  shield: 'M12 3l7 3v5c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v.5M12 11v5',
  folder: 'M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  folderOpen: 'M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v1H3zM3 10h18l-2 8H3z',
  point: 'M12 8a4 4 0 100 8 4 4 0 000-8z',
  line: 'M3 17l6-8 4 5 8-9',
  poly: 'M3 8l6-5 8 3-2 9-9 1z',
  db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
  home: 'M3 11l9-8 9 8M6 9v11h12V9',
  drive: 'M4 5h16v6H4zM4 13h16v6H4zM7 8h.01M7 16h.01',
  star: 'M12 3l2.6 6.1 6.4.6-4.8 4.3 1.4 6.3L12 17l-5.6 3.3L7.8 14 3 9.7l6.4-.6z',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  project: 'M4 4h7l2 2h7v14H4z',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  warn: 'M12 3l9 16H3zM12 9v4M12 16v.5',
  error: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v5M12 16v.5',
  loading: 'M12 3a9 9 0 019 9',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8zM4 4h12v4',
  save: 'M5 3h11l3 3v15H5zM8 3v6h7V3M8 14h8v7H8z',
  open: 'M3 6h6l2 2h10v11H3z',
  chevronRight: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  drag: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
};

export function Icon({ name, size = 16, color, className }) {
  const d = ICONS[name] || ICONS.info;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color || 'currentColor'}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flex: '0 0 auto' }}
    >
      <path d={d} />
    </svg>
  );
}

export function CatalogIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block' }}>
      <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M2 12h20M12 2c3.2 2.8 3.2 17.2 0 20M12 2c-3.2 2.8-3.2 17.2 0 20" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.75" />
      <circle cx="16.4" cy="8.2" r="1.9" fill="#b4762a" />
    </svg>
  );
}

export function ToolButton({ icon, label, onClick, active, disabled, title, compact }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title || label}
      aria-label={label || title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        height: 26,
        padding: compact ? '0 5px' : '0 8px',
        fontSize: 12,
        borderRadius: 3,
        border: `1px solid ${active ? T.accent : 'transparent'}`,
        background: active ? `color-mix(in srgb, ${T.accent} 14%, transparent)` : 'transparent',
        color: disabled ? T.t3 : T.t1,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {icon && <Icon name={icon} size={15} />}
      {label && <span>{label}</span>}
    </button>
  );
}

export function PanelHeader({ title, right, onCollapse }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        height: 24,
        padding: '0 8px',
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: 0.3,
        textTransform: 'uppercase',
        color: T.t2,
        background: T.bg2,
        borderBottom: `1px solid ${T.bar}`,
        flex: '0 0 auto',
        userSelect: 'none',
      }}
    >
      <span style={{ flex: 1 }}>{title}</span>
      {right}
      {onCollapse && (
        <button
          type="button"
          onClick={onCollapse}
          title="收起面板"
          style={{ border: 0, background: 'transparent', color: T.t3, cursor: 'pointer', fontSize: 11, padding: '0 2px' }}
        >
          ▾
        </button>
      )}
    </div>
  );
}

/** 三态复选框：checked / unchecked / partial（partial 用于图层组的弱化显示） */
export function Checkbox({ state, onChange, title, disabled }) {
  const isPartial = state === 'partial';
  return (
    <input
      type="checkbox"
      checked={state === true || isPartial}
      ref={(el) => {
        if (el) el.indeterminate = isPartial;
      }}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      title={title}
      style={{ margin: 0, cursor: disabled ? 'default' : 'pointer', flex: '0 0 auto' }}
    />
  );
}

/** 内联重命名输入框 */
export function InlineEdit({ value, onCommit, onCancel }) {
  return (
    <input
      defaultValue={value}
      autoFocus
      onFocus={(e) => e.target.select()}
      onBlur={(e) => onCommit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
        e.stopPropagation();
      }}
      style={{
        flex: 1,
        minWidth: 0,
        height: 18,
        fontSize: 12,
        padding: '0 3px',
        border: `1px solid ${T.accent}`,
        borderRadius: 2,
        background: T.bg0,
        color: T.t1,
        outline: 'none',
      }}
    />
  );
}

/** 弹出菜单 */
export function ContextMenu({ x, y, items, onClose }) {
  if (!items || !items.length) return null;
  const width = 210;
  const left = Math.min(x, window.innerWidth - width - 8);
  const top = Math.min(y, window.innerHeight - Math.min(items.length * 26 + 8, 400));
  return (
    <div
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 60 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          left,
          top,
          minWidth: width,
          maxHeight: 400,
          overflow: 'auto',
          background: T.overlay,
          border: `1px solid ${T.bar}`,
          borderRadius: 4,
          boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
          padding: 3,
          zIndex: 61,
        }}
      >
        {items.map((item, i) =>
          item === '---' ? (
            <div key={`sep-${i}`} style={{ height: 1, background: T.bar, margin: '3px 4px' }} />
          ) : (
            <button
              key={item.label + i}
              type="button"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onClick && item.onClick();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                width: '100%',
                border: 0,
                background: item.checked ? `color-mix(in srgb, ${T.accent} 12%, transparent)` : 'transparent',
                color: item.disabled ? T.t3 : T.t1,
                fontSize: 12,
                padding: '5px 8px',
                borderRadius: 3,
                cursor: item.disabled ? 'default' : 'pointer',
                textAlign: 'left',
                opacity: item.disabled ? 0.55 : 1,
              }}
            >
              <span style={{ width: 14, display: 'inline-flex' }}>{item.checked ? '✓' : item.icon ? <Icon name={item.icon} size={13} /> : null}</span>
              <span style={{ flex: 1 }}>{item.label}</span>
              {item.hint && <span style={{ fontSize: 10.5, color: T.t3 }}>{item.hint}</span>}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/** 空状态提示 */
export function EmptyHint({ children }) {
  return <div style={{ padding: 12, fontSize: 11.5, color: T.t3, lineHeight: 1.7 }}>{children}</div>;
}

/** 拖拽分隔条 */
export function Splitter({ direction = 'col', onDrag }) {
  return (
    <div
      onPointerDown={(e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const move = (ev) => onDrag({ dx: ev.clientX - startX, dy: ev.clientY - startY, x: ev.clientX, y: ev.clientY });
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
      style={{
        [direction === 'col' ? 'width' : 'height']: 4,
        flex: `0 0 4px`,
        cursor: direction === 'col' ? 'col-resize' : 'row-resize',
        background: 'transparent',
      }}
    />
  );
}