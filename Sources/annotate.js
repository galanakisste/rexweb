(() => {
  if (window.__rexwebAnnotate) return;

  const ROOT_ID = '__rexweb_annotate_root';
  const handler = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.rexwebAnnotate;
  const post = (msg) => {
    try {
      const h = handler();
      if (h) h.postMessage(msg);
    } catch (_) {}
  };

  let state = {
    active: false,
    mcpConnected: false,
    annotations: [],
  };

  let hoveredEl = null;
  let draft = null; // { targetEl, payload, anchorRect }
  let openPinId = null;
  let editMode = false;
  let rafPending = false;
  let lastUrl = location.href;

  // ------------------------------------------------------------------ DOM helpers

  function ensureRoot() {
    let host = document.getElementById(ROOT_ID);
    if (host && host.shadowRoot) return host;
    host = document.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('data-rexweb-overlay', 'true');
    Object.assign(host.style, {
      position: 'fixed',
      inset: '0',
      width: '0',
      height: '0',
      pointerEvents: 'none',
      zIndex: '2147483647',
    });
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(createStyle());

    const layer = document.createElement('div');
    layer.className = 'rw-layer';
    shadow.appendChild(layer);

    const hoverBox = document.createElement('div');
    hoverBox.className = 'rw-hover-box';
    hoverBox.hidden = true;
    const hoverLabel = document.createElement('div');
    hoverLabel.className = 'rw-hover-label';
    hoverBox.appendChild(hoverLabel);
    layer.appendChild(hoverBox);

    const pinsLayer = document.createElement('div');
    pinsLayer.className = 'rw-pins';
    layer.appendChild(pinsLayer);

    const popoverLayer = document.createElement('div');
    popoverLayer.className = 'rw-popovers';
    layer.appendChild(popoverLayer);

    const toolbar = document.createElement('div');
    toolbar.className = 'rw-toolbar';
    toolbar.hidden = true;
    layer.appendChild(toolbar);

    (document.documentElement || document.body).appendChild(host);
    return host;
  }

  function createStyle() {
    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
        font-size: 12px;
        line-height: 1.4;
        color: #18181b;
      }
      * {
        box-sizing: border-box;
      }
      .rw-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483647;
      }
      .rw-hover-box {
        position: fixed;
        pointer-events: none;
        border: 1.5px solid #2563eb;
        background: rgba(37, 99, 235, 0.08);
        border-radius: 3px;
        transition: top 40ms linear, left 40ms linear, width 40ms linear, height 40ms linear;
      }
      .rw-hover-label {
        position: absolute;
        left: -1.5px;
        top: -22px;
        max-width: 340px;
        padding: 2px 6px;
        background: #18181b;
        color: #fafafa;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        border-radius: 4px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
      }
      .rw-hover-label .rw-react {
        color: #60a5fa;
        margin-left: 4px;
      }
      .rw-pin {
        position: fixed;
        pointer-events: auto;
        width: 24px;
        height: 24px;
        margin-left: -12px;
        margin-top: -12px;
        border-radius: 999px;
        border: 2px solid #fff;
        color: #fff;
        font-size: 11px;
        font-weight: 600;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
        user-select: none;
        transition: transform 100ms ease;
      }
      .rw-pin:hover {
        transform: scale(1.12);
      }
      .rw-pin[data-status="pending"] { background: #2563eb; }
      .rw-pin[data-status="acknowledged"] { background: #d97706; }
      .rw-pin[data-status="resolved"] { background: #16a34a; }
      .rw-pin[data-status="dismissed"] { background: #71717a; }
      .rw-popover {
        position: fixed;
        pointer-events: auto;
        width: 320px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
        overflow-y: auto;
        background: #ffffff;
        color: #18181b;
        border: 1px solid rgba(24, 24, 27, 0.14);
        border-radius: 10px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .rw-pop-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .rw-el-tag {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        color: #3f3f46;
        background: #f4f4f5;
        padding: 2px 6px;
        border-radius: 4px;
        max-width: 220px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rw-meta {
        font-size: 10.5px;
        color: #71717a;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        word-break: break-all;
      }
      .rw-quote {
        font-size: 11px;
        color: #52525b;
        background: #fafafa;
        border-left: 2px solid #d4d4d8;
        padding: 4px 8px;
        border-radius: 2px;
        max-height: 60px;
        overflow: hidden;
      }
      .rw-badge {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        padding: 2px 6px;
        border-radius: 999px;
        color: #fff;
        flex-shrink: 0;
      }
      .rw-badge[data-status="pending"] { background: #2563eb; }
      .rw-badge[data-status="acknowledged"] { background: #d97706; }
      .rw-badge[data-status="resolved"] { background: #16a34a; }
      .rw-badge[data-status="dismissed"] { background: #71717a; }
      .rw-comment-text {
        font-size: 12.5px;
        color: #18181b;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .rw-thread {
        display: flex;
        flex-direction: column;
        gap: 6px;
        border-top: 1px solid #f4f4f5;
        padding-top: 8px;
      }
      .rw-msg {
        font-size: 11.5px;
        padding: 6px 8px;
        border-radius: 6px;
        background: #f4f4f5;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .rw-msg[data-role="agent"] {
        background: #eff6ff;
        border: 1px solid #dbeafe;
      }
      .rw-msg-role {
        font-size: 10px;
        font-weight: 600;
        color: #52525b;
        margin-bottom: 2px;
        text-transform: uppercase;
      }
      textarea.rw-input {
        width: 100%;
        min-height: 68px;
        resize: vertical;
        border: 1px solid #d4d4d8;
        border-radius: 6px;
        padding: 7px 8px;
        font-family: inherit;
        font-size: 12px;
        color: #18181b;
        background: #fff;
        outline: none;
      }
      textarea.rw-input:focus {
        border-color: #2563eb;
        box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
      }
      input.rw-reply-input {
        width: 100%;
        border: 1px solid #d4d4d8;
        border-radius: 6px;
        padding: 5px 8px;
        font-family: inherit;
        font-size: 12px;
        color: #18181b;
        background: #fff;
        outline: none;
      }
      input.rw-reply-input:focus {
        border-color: #2563eb;
      }
      .rw-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 6px;
        flex-wrap: wrap;
      }
      .rw-actions-left {
        margin-right: auto;
        display: flex;
        gap: 4px;
      }
      .rw-btn {
        appearance: none;
        border: 1px solid #d4d4d8;
        background: #fff;
        color: #18181b;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 500;
        padding: 4px 9px;
        border-radius: 6px;
        cursor: pointer;
        white-space: nowrap;
      }
      .rw-btn:hover { background: #f4f4f5; }
      .rw-btn-primary {
        background: #2563eb;
        border-color: #2563eb;
        color: #fff;
      }
      .rw-btn-primary:hover { background: #1d4ed8; }
      .rw-btn-danger {
        color: #dc2626;
        border-color: #fecaca;
      }
      .rw-btn-danger:hover { background: #fef2f2; }
      .rw-toolbar {
        position: fixed;
        right: 16px;
        bottom: 16px;
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 8px;
        background: #18181b;
        color: #fafafa;
        border-radius: 999px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
        font-size: 11.5px;
        user-select: none;
      }
      .rw-toolbar[hidden] { display: none; }
      .rw-tb-btn {
        appearance: none;
        border: none;
        background: transparent;
        color: #e4e4e7;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 500;
        padding: 4px 8px;
        border-radius: 999px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .rw-tb-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #fff;
      }
      .rw-tb-btn[data-active="true"] {
        background: #2563eb;
        color: #fff;
      }
      .rw-count {
        background: rgba(255, 255, 255, 0.18);
        color: #fff;
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
      }
      .rw-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #71717a;
        display: inline-block;
        flex-shrink: 0;
      }
      .rw-dot[data-connected="true"] {
        background: #22c55e;
        box-shadow: 0 0 6px rgba(34, 197, 94, 0.7);
      }
      .rw-sep {
        width: 1px;
        height: 16px;
        background: rgba(255, 255, 255, 0.18);
      }
      .rw-hint {
        font-size: 10px;
        color: #71717a;
        margin-right: auto;
      }
      @media (prefers-color-scheme: dark) {
        .rw-popover {
          background: #1f1f23;
          color: #f4f4f5;
          border-color: rgba(255, 255, 255, 0.14);
        }
        .rw-el-tag {
          background: #2e2e35;
          color: #e4e4e7;
        }
        .rw-meta, .rw-hint { color: #a1a1aa; }
        .rw-quote {
          background: #27272d;
          border-left-color: #52525b;
          color: #d4d4d8;
        }
        .rw-comment-text { color: #f4f4f5; }
        .rw-thread { border-top-color: rgba(255, 255, 255, 0.08); }
        .rw-msg { background: #2b2b32; color: #f4f4f5; }
        .rw-msg[data-role="agent"] { background: #1e293b; border-color: #334155; }
        .rw-msg-role { color: #a1a1aa; }
        textarea.rw-input, input.rw-reply-input {
          background: #141417;
          border-color: #3f3f46;
          color: #f4f4f5;
        }
        .rw-btn {
          background: #27272d;
          border-color: #3f3f46;
          color: #f4f4f5;
        }
        .rw-btn:hover { background: #33333b; }
        .rw-btn-primary {
          background: #2563eb;
          border-color: #2563eb;
          color: #fff;
        }
        .rw-btn-danger {
          color: #f87171;
          border-color: #7f1d1d;
        }
        .rw-btn-danger:hover { background: #450a0a; }
      }
    `;
    return style;
  }

  function isOverlayEvent(e) {
    const path = e.composedPath ? e.composedPath() : [];
    const root = document.getElementById(ROOT_ID);
    return !!(root && (path.includes(root) || e.target === root));
  }

  function getReactComponents(el) {
    try {
      const key = Object.keys(el).find(
        (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
      );
      if (!key) return '';
      let fiber = el[key];
      const names = [];
      let hops = 0;
      while (fiber && names.length < 6 && hops < 40) {
        hops++;
        const t = fiber.type;
        const name =
          typeof t === 'function'
            ? t.displayName || t.name
            : typeof t === 'object' && t && (t.displayName || (t.render && (t.render.displayName || t.render.name)));
        if (name && typeof name === 'string' && name.length > 1 && /^[A-Z]/.test(name)) {
          if (!names.includes(name)) names.push(name);
        }
        fiber = fiber.return;
      }
      return names.join(' < ');
    } catch (_) {
      return '';
    }
  }

  function cssEscape(str) {
    if (window.CSS && CSS.escape) return CSS.escape(str);
    return String(str).replace(/([^\w-])/g, '\\$1');
  }

  function isUnique(sel) {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch (_) {
      return false;
    }
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return 'body';
    if (el.id) {
      const idSel = '#' + cssEscape(el.id);
      if (isUnique(idSel)) return idSel;
    }
    const testId = el.getAttribute('data-testid') || el.getAttribute('data-test');
    if (testId) {
      const attr = el.hasAttribute('data-testid') ? 'data-testid' : 'data-test';
      const sel = `[${attr}="${String(testId).replace(/"/g, '\\"')}"]`;
      if (isUnique(sel)) return sel;
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && depth < 4) {
      const tag = cur.tagName.toLowerCase();
      if (cur.id) {
        const idSel = '#' + cssEscape(cur.id);
        if (isUnique(idSel)) {
          parts.unshift(idSel);
          break;
        }
      }
      let seg = tag;
      const cls = Array.from(cur.classList || [])
        .filter((c) => c && c.length < 40 && !/^(hover|focus|active|is-|rw-)/.test(c))
        .slice(0, 2);
      if (cls.length) seg += '.' + cls.map(cssEscape).join('.');
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        if (siblings.length > 1) {
          seg += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(seg);
      const joined = parts.join(' > ');
      if (isUnique(joined)) return joined;
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ') || el.tagName.toLowerCase();
  }

  function describeElement(el) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const text = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || el.getAttribute('alt') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
    if (text) return `${tag} "${text}"`;
    if (role) return `${tag}[role=${role}]`;
    if (el.id) return `${tag}#${el.id}`;
    return tag;
  }

  function buildPayload(el, clickEvent) {
    const rect = el.getBoundingClientRect();
    const vw = Math.max(window.innerWidth || 1, 1);
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    const clickX = clickEvent ? clickEvent.clientX : rect.left + rect.width / 2;
    const clickY = clickEvent ? clickEvent.clientY : rect.top + rect.height / 2;
    const sel = window.getSelection ? String(window.getSelection()).trim() : '';
    const classes = Array.from(el.classList || []).join(' ');
    const nearby = (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    const reactComponents = getReactComponents(el);
    return {
      element: describeElement(el),
      elementPath: buildSelector(el),
      x: Math.round((clickX / vw) * 10000) / 100,
      y: Math.round((clickY + scrollY) * 10) / 10,
      boundingBox: {
        x: Math.round((rect.left + scrollX) * 10) / 10,
        y: Math.round((rect.top + scrollY) * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      },
      cssClasses: classes || undefined,
      selectedText: sel ? sel.slice(0, 500) : undefined,
      nearbyText: nearby || undefined,
      reactComponents: reactComponents || undefined,
      timestamp: Date.now(),
      url: location.href,
    };
  }

  function buildMarkdown() {
    const list = state.annotations || [];
    if (!list.length) return 'No annotations.';
    const lines = [`## Page Feedback: ${location.href}`, ''];
    list.forEach((a, idx) => {
      const status = a.status || 'pending';
      lines.push(`### ${idx + 1}. ${a.element || 'element'} (${status})`);
      lines.push(`- **Selector:** \`${a.elementPath || ''}\``);
      if (a.reactComponents) lines.push(`- **React:** \`${a.reactComponents}\``);
      if (a.selectedText) lines.push(`- **Selected text:** "${a.selectedText}"`);
      lines.push(`- **Comment:** ${a.comment || ''}`);
      if (Array.isArray(a.thread) && a.thread.length) {
        lines.push(`- **Thread:**`);
        a.thread.forEach((m) => {
          lines.push(`  - **${m.role}:** ${m.content}`);
        });
      }
      lines.push('');
    });
    return lines.join('\n').trim() + '\n';
  }

  function positionPopover(pop, anchorX, anchorY) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = pop.offsetWidth || 320;
    const h = pop.offsetHeight || 180;
    let left = anchorX + 14;
    let top = anchorY + 14;
    if (left + w > vw - 12) left = Math.max(12, anchorX - w - 14);
    if (top + h > vh - 12) top = Math.max(12, vh - h - 12);
    if (left < 12) left = 12;
    if (top < 12) top = 12;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function annotationPoint(a) {
    if (a.elementPath) {
      try {
        const el = document.querySelector(a.elementPath);
        if (el) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            return { x: r.right, y: r.top, rect: r };
          }
        }
      } catch (_) {}
    }
    const bb = a.boundingBox;
    if (bb && typeof bb.x === 'number' && typeof bb.y === 'number') {
      const x = bb.x - (window.scrollX || 0) + (bb.width || 0);
      const y = bb.y - (window.scrollY || 0);
      return { x, y, rect: null };
    }
    const vx = ((typeof a.x === 'number' ? a.x : 50) / 100) * Math.max(window.innerWidth || 1, 1);
    const vy = (typeof a.y === 'number' ? a.y : 100) - (window.scrollY || 0);
    return { x: vx, y: vy, rect: null };
  }

  // ------------------------------------------------------------------ rendering

  function scheduleRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      renderPins();
      renderHover();
    });
  }

  function renderHover() {
    const host = ensureRoot();
    const box = host.shadowRoot.querySelector('.rw-hover-box');
    const label = host.shadowRoot.querySelector('.rw-hover-label');
    if (!state.active || !hoveredEl || draft || openPinId) {
      box.hidden = true;
      return;
    }
    if (!document.contains(hoveredEl)) {
      hoveredEl = null;
      box.hidden = true;
      return;
    }
    const r = hoveredEl.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
    label.style.top = r.top < 26 ? `${r.height + 4}px` : '-22px';
    label.textContent = buildSelector(hoveredEl);
    const rc = getReactComponents(hoveredEl);
    if (rc) {
      const span = document.createElement('span');
      span.className = 'rw-react';
      span.textContent = rc.split(' < ')[0];
      label.appendChild(span);
    }
  }

  function renderPins() {
    const host = ensureRoot();
    const pinsLayer = host.shadowRoot.querySelector('.rw-pins');
    pinsLayer.textContent = '';
    const list = state.annotations || [];
    list.forEach((a, idx) => {
      const pt = annotationPoint(a);
      if (pt.y < -40 || pt.y > window.innerHeight + 40 || pt.x < -40 || pt.x > window.innerWidth + 40) return;
      const pin = document.createElement('button');
      pin.className = 'rw-pin';
      pin.type = 'button';
      pin.textContent = String(idx + 1);
      pin.setAttribute('data-status', a.status || 'pending');
      pin.title = `${a.element || 'Element'}: ${a.comment || ''}`;
      pin.style.left = `${Math.max(14, Math.min(window.innerWidth - 14, pt.x))}px`;
      pin.style.top = `${Math.max(14, Math.min(window.innerHeight - 14, pt.y))}px`;
      pin.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        draft = null;
        editMode = false;
        openPinId = openPinId === a.id ? null : a.id;
        renderPopover();
        renderHover();
      });
      pinsLayer.appendChild(pin);
    });
  }

  function renderPopover() {
    const host = ensureRoot();
    const popLayer = host.shadowRoot.querySelector('.rw-popovers');
    popLayer.textContent = '';

    if (draft) {
      const pop = document.createElement('div');
      pop.className = 'rw-popover';

      const head = document.createElement('div');
      head.className = 'rw-pop-head';
      const elTag = document.createElement('span');
      elTag.className = 'rw-el-tag';
      elTag.textContent = draft.payload.element;
      head.appendChild(elTag);
      const badge = document.createElement('span');
      badge.className = 'rw-badge';
      badge.setAttribute('data-status', 'pending');
      badge.textContent = 'New';
      head.appendChild(badge);
      pop.appendChild(head);

      const meta = document.createElement('div');
      meta.className = 'rw-meta';
      meta.textContent = draft.payload.elementPath + (draft.payload.reactComponents ? ` · ${draft.payload.reactComponents}` : '');
      pop.appendChild(meta);

      if (draft.payload.selectedText) {
        const q = document.createElement('div');
        q.className = 'rw-quote';
        q.textContent = `"${draft.payload.selectedText}"`;
        pop.appendChild(q);
      }

      const ta = document.createElement('textarea');
      ta.className = 'rw-input';
      ta.placeholder = 'Leave feedback for your coding agent…';
      pop.appendChild(ta);

      const actions = document.createElement('div');
      actions.className = 'rw-actions';
      const hint = document.createElement('span');
      hint.className = 'rw-hint';
      hint.textContent = '⌘↵ save · Esc cancel';
      actions.appendChild(hint);

      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'rw-btn';
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        draft = null;
        renderPopover();
        renderHover();
      });

      const saveBtn = document.createElement('button');
      saveBtn.className = 'rw-btn rw-btn-primary';
      saveBtn.type = 'button';
      saveBtn.textContent = 'Save';
      const submit = () => {
        const text = ta.value.trim();
        if (!text) {
          ta.focus();
          return;
        }
        const payload = Object.assign({}, draft.payload, { comment: text });
        draft = null;
        post({ action: 'add', url: location.href, annotation: payload });
        renderPopover();
        renderHover();
      };
      saveBtn.addEventListener('click', submit);
      ta.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          draft = null;
          renderPopover();
          renderHover();
        }
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(saveBtn);
      pop.appendChild(actions);
      popLayer.appendChild(pop);

      const ax = draft.anchorRect ? draft.anchorRect.left + Math.min(draft.anchorRect.width, 40) : window.innerWidth / 2;
      const ay = draft.anchorRect ? draft.anchorRect.bottom : window.innerHeight / 2;
      positionPopover(pop, ax, ay);
      setTimeout(() => ta.focus(), 0);
      return;
    }

    if (openPinId) {
      const a = (state.annotations || []).find((item) => item.id === openPinId);
      if (!a) {
        openPinId = null;
        return;
      }
      const pop = document.createElement('div');
      pop.className = 'rw-popover';

      const head = document.createElement('div');
      head.className = 'rw-pop-head';
      const elTag = document.createElement('span');
      elTag.className = 'rw-el-tag';
      elTag.textContent = a.element || 'element';
      head.appendChild(elTag);
      const badge = document.createElement('span');
      badge.className = 'rw-badge';
      badge.setAttribute('data-status', a.status || 'pending');
      badge.textContent = a.status || 'pending';
      head.appendChild(badge);
      pop.appendChild(head);

      const meta = document.createElement('div');
      meta.className = 'rw-meta';
      meta.textContent = (a.elementPath || '') + (a.reactComponents ? ` · ${a.reactComponents}` : '');
      pop.appendChild(meta);

      if (a.selectedText) {
        const q = document.createElement('div');
        q.className = 'rw-quote';
        q.textContent = `"${a.selectedText}"`;
        pop.appendChild(q);
      }

      if (editMode) {
        const ta = document.createElement('textarea');
        ta.className = 'rw-input';
        ta.value = a.comment || '';
        pop.appendChild(ta);

        const acts = document.createElement('div');
        acts.className = 'rw-actions';
        const cancel = document.createElement('button');
        cancel.className = 'rw-btn';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', () => {
          editMode = false;
          renderPopover();
        });
        const save = document.createElement('button');
        save.className = 'rw-btn rw-btn-primary';
        save.textContent = 'Save';
        const commit = () => {
          const text = ta.value.trim();
          if (!text) return;
          editMode = false;
          post({ action: 'update', id: a.id, url: location.href, patch: { comment: text } });
          renderPopover();
        };
        save.addEventListener('click', commit);
        ta.addEventListener('keydown', (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        });
        acts.appendChild(cancel);
        acts.appendChild(save);
        pop.appendChild(acts);
        setTimeout(() => ta.focus(), 0);
      } else {
        const comment = document.createElement('div');
        comment.className = 'rw-comment-text';
        comment.textContent = a.comment || '';
        pop.appendChild(comment);
      }

      if (Array.isArray(a.thread) && a.thread.length) {
        const thread = document.createElement('div');
        thread.className = 'rw-thread';
        a.thread.forEach((m) => {
          const msg = document.createElement('div');
          msg.className = 'rw-msg';
          msg.setAttribute('data-role', m.role || 'human');
          const role = document.createElement('div');
          role.className = 'rw-msg-role';
          role.textContent = m.role === 'agent' ? 'Agent' : 'You';
          const body = document.createElement('div');
          body.textContent = m.content || '';
          msg.appendChild(role);
          msg.appendChild(body);
          thread.appendChild(msg);
        });
        pop.appendChild(thread);
      }

      const replyForm = document.createElement('form');
      replyForm.style.display = 'flex';
      replyForm.style.gap = '6px';
      const replyInput = document.createElement('input');
      replyInput.className = 'rw-reply-input';
      replyInput.placeholder = 'Reply to thread…';
      const replyBtn = document.createElement('button');
      replyBtn.className = 'rw-btn';
      replyBtn.type = 'submit';
      replyBtn.textContent = 'Reply';
      replyForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = replyInput.value.trim();
        if (!text) return;
        replyInput.value = '';
        post({ action: 'reply', id: a.id, url: location.href, content: text });
      });
      replyForm.appendChild(replyInput);
      replyForm.appendChild(replyBtn);
      pop.appendChild(replyForm);

      const acts = document.createElement('div');
      acts.className = 'rw-actions';
      const left = document.createElement('div');
      left.className = 'rw-actions-left';

      const editBtn = document.createElement('button');
      editBtn.className = 'rw-btn';
      editBtn.type = 'button';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        editMode = true;
        renderPopover();
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'rw-btn rw-btn-danger';
      delBtn.type = 'button';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => {
        openPinId = null;
        post({ action: 'delete', id: a.id, url: location.href });
        renderPopover();
      });

      left.appendChild(editBtn);
      left.appendChild(delBtn);
      acts.appendChild(left);

      const resolveBtn = document.createElement('button');
      resolveBtn.className = 'rw-btn rw-btn-primary';
      resolveBtn.type = 'button';
      const isResolved = a.status === 'resolved';
      resolveBtn.textContent = isResolved ? 'Reopen' : 'Resolve';
      resolveBtn.addEventListener('click', () => {
        post({
          action: 'update',
          id: a.id,
          url: location.href,
          patch: { status: isResolved ? 'pending' : 'resolved', resolvedBy: isResolved ? undefined : 'human' },
        });
      });
      acts.appendChild(resolveBtn);

      const closeBtn = document.createElement('button');
      closeBtn.className = 'rw-btn';
      closeBtn.type = 'button';
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', () => {
        openPinId = null;
        editMode = false;
        renderPopover();
      });
      acts.appendChild(closeBtn);

      pop.appendChild(acts);
      popLayer.appendChild(pop);

      const pt = annotationPoint(a);
      positionPopover(pop, pt.x, pt.y);
    }
  }

  function renderToolbar() {
    const host = ensureRoot();
    const tb = host.shadowRoot.querySelector('.rw-toolbar');
    const count = (state.annotations || []).length;
    if (!state.active && count === 0) {
      tb.hidden = true;
      return;
    }
    tb.hidden = false;
    tb.textContent = '';

    const dot = document.createElement('span');
    dot.className = 'rw-dot';
    dot.setAttribute('data-connected', String(!!state.mcpConnected));
    dot.title = state.mcpConnected
      ? 'Synced live with agentation-mcp (localhost:4747)'
      : 'Local only (agentation-mcp not running)';
    tb.appendChild(dot);

    const inspectBtn = document.createElement('button');
    inspectBtn.className = 'rw-tb-btn';
    inspectBtn.type = 'button';
    inspectBtn.setAttribute('data-active', String(!!state.active));
    inspectBtn.textContent = state.active ? 'Annotating' : 'Annotate';
    inspectBtn.title = 'Toggle inspect mode (Shift-Cmd-A)';
    inspectBtn.addEventListener('click', () => {
      post({ action: 'setActive', active: !state.active });
    });
    tb.appendChild(inspectBtn);

    if (count > 0) {
      const badge = document.createElement('span');
      badge.className = 'rw-count';
      badge.textContent = String(count);
      tb.appendChild(badge);
    }

    const sep = document.createElement('span');
    sep.className = 'rw-sep';
    tb.appendChild(sep);

    const copyBtn = document.createElement('button');
    copyBtn.className = 'rw-tb-btn';
    copyBtn.type = 'button';
    copyBtn.textContent = 'Copy MD';
    copyBtn.title = 'Copy structured Markdown feedback';
    copyBtn.addEventListener('click', () => {
      post({ action: 'copy', text: buildMarkdown() });
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy MD'), 1200);
    });
    tb.appendChild(copyBtn);

    if (count > 0) {
      const clearBtn = document.createElement('button');
      clearBtn.className = 'rw-tb-btn';
      clearBtn.type = 'button';
      clearBtn.textContent = 'Clear';
      clearBtn.addEventListener('click', () => {
        openPinId = null;
        draft = null;
        post({ action: 'clear', url: location.href });
      });
      tb.appendChild(clearBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'rw-tb-btn';
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.title = 'Exit annotation mode';
    closeBtn.addEventListener('click', () => {
      draft = null;
      openPinId = null;
      post({ action: 'setActive', active: false });
    });
    tb.appendChild(closeBtn);
  }

  function renderAll() {
    renderToolbar();
    renderPins();
    renderPopover();
    renderHover();
  }

  // ------------------------------------------------------------------ events

  document.addEventListener(
    'mousemove',
    (e) => {
      if (!state.active || draft || openPinId) return;
      if (isOverlayEvent(e)) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el.id === ROOT_ID) return;
      hoveredEl = el;
      scheduleRender();
    },
    true
  );

  document.addEventListener(
    'click',
    (e) => {
      if (isOverlayEvent(e)) return;
      if (!state.active) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (openPinId) {
        openPinId = null;
        editMode = false;
        renderPopover();
      }
      const el = document.elementFromPoint(e.clientX, e.clientY) || e.target;
      if (!el || el.id === ROOT_ID) return;
      draft = {
        targetEl: el,
        payload: buildPayload(el, e),
        anchorRect: el.getBoundingClientRect(),
      };
      renderHover();
      renderPopover();
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      if (draft) {
        e.preventDefault();
        draft = null;
        renderPopover();
        renderHover();
      } else if (openPinId) {
        e.preventDefault();
        openPinId = null;
        editMode = false;
        renderPopover();
        renderHover();
      } else if (state.active) {
        e.preventDefault();
        post({ action: 'setActive', active: false });
      }
    },
    true
  );

  window.addEventListener('scroll', scheduleRender, { passive: true, capture: true });
  window.addEventListener('resize', scheduleRender, { passive: true });

  const checkRoute = () => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      draft = null;
      openPinId = null;
      hoveredEl = null;
      post({ action: 'ready', url: location.href });
    }
  };
  window.addEventListener('popstate', checkRoute);
  window.addEventListener('hashchange', checkRoute);

  // Hook SPA history mutations lightly
  ['pushState', 'replaceState'].forEach((fn) => {
    const orig = history[fn];
    if (typeof orig !== 'function') return;
    history[fn] = function () {
      const r = orig.apply(this, arguments);
      setTimeout(checkRoute, 0);
      return r;
    };
  });

  // ------------------------------------------------------------------ public API

  window.__rexwebAnnotate = {
    setActive(on) {
      state.active = !!on;
      if (!state.active) {
        hoveredEl = null;
        draft = null;
      }
      renderAll();
    },
    toggle() {
      this.setActive(!state.active);
    },
    setState(next) {
      if (!next || typeof next !== 'object') return;
      if (typeof next.active === 'boolean') state.active = next.active;
      if (typeof next.mcpConnected === 'boolean') state.mcpConnected = next.mcpConnected;
      if (Array.isArray(next.annotations)) state.annotations = next.annotations;
      if (!state.active) {
        hoveredEl = null;
      }
      if (openPinId && !state.annotations.some((a) => a.id === openPinId)) {
        openPinId = null;
        editMode = false;
      }
      renderAll();
    },
    getMarkdown: buildMarkdown,
  };

  post({ action: 'ready', url: location.href });
})();
