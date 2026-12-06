import { helpText } from './help.js';
// Small DOM toolkit for the inspector panels.
const P = {
  upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  scene: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.2 8.2a3.8 3.8 0 0 1 0 7.6"/><path d="M18.8 5.6a7.2 7.2 0 0 1 0 12.8"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M20 9l-6 6M14 9l6 6"/>',
  material: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 9.6a4.4 4.4 0 0 1 3.3-2.7"/><path d="M3.6 13.2c3.4 1.9 13.4 1.9 16.8 0"/>',
  effects: '<path d="M12 3.5 13.7 8.3 18.5 10 13.7 11.7 12 16.5 10.3 11.7 5.5 10 10.3 8.3Z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>',
  camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>',
  ruler: '<path d="M3 16.5 16.5 3 21 7.5 7.5 21Z"/><path d="M7.2 12.3 9 14.1M10.2 9.3 12 11.1M13.2 6.3 15 8.1"/>',
  walk: '<circle cx="13.5" cy="4.5" r="1.7"/><path d="M9.5 21l2.2-6.3 2.8 2.6V21"/><path d="M7.5 12.2 9.8 8l4 .8 2.2 3.4 2.5 1"/><path d="M11.7 14.7 13 9"/>',
  play: '<path d="M8 5.5v13l10.5-6.5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7.5 5.5h3v13h-3zM13.5 5.5h3v13h-3z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none"/>',
  rec: '<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  home: '<path d="M4 11 12 4l8 7"/><path d="M6.5 9.5V20h11V9.5"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  more: '<circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.4 7.6A16.3 16.3 0 0 0 2.5 12S6 18.5 12 18.5c1.5 0 2.9-.4 4.1-1"/>',
  cut: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8 7.6 20 18M8 16.4 20 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/>',
  panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5v15"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.7"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  bulb: '<path d="M9 17h6M10 20.5h4"/><path d="M12 3.5a5.5 5.5 0 0 0-3.3 9.9c.8.6 1.3 1.4 1.3 2.3V17h4v-1.3c0-.9.5-1.7 1.3-2.3A5.5 5.5 0 0 0 12 3.5Z"/>',
  target: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  save: '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4Z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  folder: '<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5Z"/>',
  plan: '<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/><path d="M3.5 11h7V3.5M10.5 15v5.5M14 11h6.5"/>',
  gear: '<path d="M9.2 6.2L9.5 3.3A9.0 9.0 0 0 1 14.5 3.3L14.8 6.2A6.5 6.5 0 0 1 15.6 6.6L18.3 5.5A9.0 9.0 0 0 1 20.7 9.8L18.5 11.5A6.5 6.5 0 0 1 18.5 12.5L20.7 14.2A9.0 9.0 0 0 1 18.3 18.5L15.6 17.4A6.5 6.5 0 0 1 14.8 17.8L14.5 20.7A9.0 9.0 0 0 1 9.5 20.7L9.2 17.8A6.5 6.5 0 0 1 8.4 17.4L5.7 18.5A9.0 9.0 0 0 1 3.3 14.2L5.5 12.5A6.5 6.5 0 0 1 5.5 11.5L3.3 9.8A9.0 9.0 0 0 1 5.7 5.5L8.4 6.6A6.5 6.5 0 0 1 9.2 6.2Z"/><circle cx="12" cy="12" r="3"/>',
  wrench: '<path d="M14.6 6.2a4 4 0 0 0-5.3 5.1L4.2 16.4a1.6 1.6 0 0 0 2.3 2.3l5.1-5.1a4 4 0 0 0 5.1-5.3l-2.4 2.4-2.1-.6-.6-2.1Z"/>',
  car: '<path d="M4.5 16.5h15v-3.8l-1.8-4.4a1.5 1.5 0 0 0-1.4-.9H7.7a1.5 1.5 0 0 0-1.4.9l-1.8 4.4Z"/><path d="M4.5 12.7h15"/><circle cx="8" cy="16.6" r="1.7"/><circle cx="16" cy="16.6" r="1.7"/>',
  person: '<circle cx="12" cy="5.2" r="2.2"/><path d="M8.5 21v-6.2l-1.3-.6V10.5a2 2 0 0 1 2-2h5.6a2 2 0 0 1 2 2v3.7l-1.3.6V21M12 14.8V21"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  turnL: '<path d="M4.5 9.5A8 8 0 1 1 4 14"/><path d="M4 4.5v5h5"/>', turnR: '<path d="M19.5 9.5A8 8 0 1 0 20 14"/><path d="M20 4.5v5h-5"/>',
};
export const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;

let idn = 0;
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

// Sections start folded and remember whether you opened them (by title), since panes are rebuilt often.
const OPEN = new Map();
export function section(parent, title, { open = false, note } = {}) {
  const d = h('details', { class: 'sec' });
  d.open = OPEN.has(title) ? OPEN.get(title) : false;
  d.append(h('summary', {}, h('span', { text: title }), note ? h('em', { text: note }) : null));
  d.addEventListener('toggle', () => OPEN.set(title, d.open));
  const body = h('div', { class: 'sec-body' });
  d.append(body); parent.append(d);
  return body;
}

// ---------- What a setting does: the ? beside it ----------
// One shared bubble (a popover, so it sits in the top layer above the panel and closes on a click elsewhere or
// Escape), placed beside the ? that opened it.
let tip = null, tipFor = null, tipClosedAt = 0;
function helpTip() {
  if (tip) return tip;
  tip = h('div', { class: 'help-tip', id: 'help-tip', role: 'note' });
  tip.setAttribute('popover', 'auto');
  // beforetoggle fires at once (toggle comes later), so a click on the same ? can tell it has just closed.
  tip.addEventListener('beforetoggle', (e) => { if (e.newState === 'closed') { tipClosedAt = performance.now(); tipFor?.setAttribute('aria-expanded', 'false'); } });
  document.body.append(tip);
  // It stays beside its ?, so it closes when the panel under it scrolls.
  addEventListener('scroll', (e) => { if (e.target !== tip && tip.matches(':popover-open')) tip.hidePopover(); }, true);
  return tip;
}
function showHelp(btn, label, text) {
  const t = helpTip();
  // A click on the same ? closes it (the click outside has just closed it, so don't open it again).
  if (tipFor === btn && performance.now() - tipClosedAt < 250) { tipFor = null; return; }
  if (tipFor === btn && t.matches(':popover-open')) { t.hidePopover(); tipFor = null; return; } // Enter or Space again
  if (t.matches(':popover-open')) t.hidePopover();
  t.replaceChildren(h('strong', { text: label }), h('p', { text }));
  tipFor = btn; btn.setAttribute('aria-expanded', 'true');
  t.style.left = '0px'; t.style.top = '0px';
  t.showPopover();
  // Beside the ?: below it if there is room, else above; kept inside the window.
  const r = btn.getBoundingClientRect(), w = t.offsetWidth, ht = t.offsetHeight, pad = 8;
  const x = Math.min(Math.max(pad, r.left + r.width / 2 - w / 2), innerWidth - w - pad);
  const y = r.bottom + 6 + ht + pad <= innerHeight ? r.bottom + 6 : Math.max(pad, r.top - 6 - ht);
  t.style.left = `${Math.round(x)}px`; t.style.top = `${Math.round(y)}px`;
}
// The ? button for a control (null when there is nothing to say). The explanation is the control's own hint, or
// the one for its label (and section) in help.js.
function helpBtn(parent, label, hint) {
  const sec = parent?.closest?.('details')?.querySelector(':scope > summary > span')?.textContent || '';
  const text = hint || helpText(label, sec);
  if (!text || !label) return null;
  const b = h('button', { type: 'button', class: 'help-q', 'aria-label': `What is ${label}?`, 'aria-expanded': 'false', 'aria-controls': 'help-tip', text: '?' });
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); showHelp(b, label, text); });
  return b;
}
// Sliders with no default given go back to the value they had when first shown in this session.
const FIRST = new Map();

// def: the reset button (and double-clicking the slider or its value) puts it back to this value.
export function slider(parent, { id, label, min, max, step = 0.01, value, fmt = (v) => v, onInput, onChange, hint, def }) {
  id = id || 'sl' + idn++;
  if (def === undefined) {
    const sec = parent?.closest?.('details')?.querySelector(':scope > summary > span')?.textContent || '';
    const key = `${sec}|${label}|${min}|${max}`;
    if (!FIRST.has(key)) FIRST.set(key, +value);
    def = FIRST.get(key);
  }
  // The number beside the slider can be typed into. A slider is quick but coarse; some values want to be
  // exact, or copied from a drawing. It is a text box rather than a number spinner so it can show "45\u00b0"
  // or "120%" while idle and the plain number while being edited.
  const out = h('input', { type: 'text', inputmode: 'decimal', class: 'sl-val', id: id + '-v', value: fmt(value),
    'aria-label': `${label}, type a value`, autocomplete: 'off', spellcheck: 'false' });
  const input = h('input', { type: 'range', id, min, max, step, value });
  // A small reset button shows once the value differs from its default (double-click still works).
  const rst = h('button', { type: 'button', class: 'sl-reset', title: 'Reset to default', 'aria-label': `Reset ${label}`, text: '\u21BA' });
  const wrap = h('div', { class: 'ctl ctl-slider' }, h('div', { class: 'ctl-head' }, h('span', { class: 'ctl-name' }, h('label', { for: id, text: label }), helpBtn(parent, label, hint)), h('span', {}, rst, out)), input, hint ? h('small', { text: hint }) : null);
  const paint = () => {
    const p = ((input.value - min) / (max - min)) * 100; input.style.setProperty('--p', p + '%');
    // Screen readers hear the value as shown (with its unit), not the slider's raw number.
    input.setAttribute('aria-valuetext', String(fmt(parseFloat(input.value))));
    // Always there; greyed out while the value is already the default.
    rst.disabled = Math.abs(parseFloat(input.value) - def) < step / 2;
  };
  const show = (v) => { out.value = fmt(v); };
  input.addEventListener('input', () => { const v = parseFloat(input.value); show(v); paint(); onInput && onInput(v); });
  input.addEventListener('change', () => onChange && onChange(parseFloat(input.value)));

  // What the typed number means. Most of these labels are the value in another unit - per cent, degrees,
  // millimetres - so typing "45" into a slider that reads "45\u00b0" has to give 45 degrees, not 45 radians.
  // The factor is measured from the formatter itself at three points; a label that is not a plain multiple
  // of the value (a clock time, say) fails the check and the box then takes the raw number instead.
  const unit = (() => {
    const pts = [min + (max - min) * 0.25, min + (max - min) * 0.5, min + (max - min) * 0.75].filter((v) => Math.abs(v) > 1e-6);
    const ks = pts.map((v) => parseFloat(String(fmt(v)).replace(/[^0-9.+-]/g, '')) / v);
    if (!ks.length || ks.some((k) => !isFinite(k) || k === 0)) return 1;
    return ks.every((k) => Math.abs(k - ks[0]) < Math.abs(ks[0]) * 0.02) ? ks[0] : 1;
  })();
  const commit = () => {
    const typed = parseFloat(out.value.replace(/[^0-9.+-]/g, ''));
    if (isFinite(typed)) {
      const v = Math.min(max, Math.max(min, Math.round((typed / unit) / step) * step));
      input.value = v; const got = parseFloat(input.value);
      show(got); paint(); onInput && onInput(got); onChange && onChange(got);
    } else show(parseFloat(input.value));
    out.classList.remove('editing');
  };
  out.addEventListener('focus', () => { out.classList.add('editing'); out.value = String(+(parseFloat(input.value) * unit).toFixed(4)); out.select(); });
  out.addEventListener('blur', commit);
  out.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); out.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); out.value = String(+(parseFloat(input.value) * unit).toFixed(4)); out.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
      const v = Math.min(max, Math.max(min, parseFloat(input.value) + d));
      input.value = v; const got = parseFloat(input.value);
      out.value = String(+(got * unit).toFixed(4)); paint(); onInput && onInput(got); onChange && onChange(got);
    }
    e.stopPropagation();          // the viewer's own keyboard shortcuts must not fire while typing
  });
  {
    const reset = () => { input.value = def; const v = parseFloat(input.value); show(v); paint(); onInput && onInput(v); onChange && onChange(v); };
    input.addEventListener('dblclick', reset);
    rst.addEventListener('click', () => { reset(); input.focus(); });
    out.title = 'Type a value';
  }
  paint(); parent.append(wrap);
  return { el: wrap, input, set(v) { input.value = v; show(+v); paint(); } };
}

export function toggle(parent, { id, label, value, onChange, hint }) {
  id = id || 'tg' + idn++;
  const input = h('input', { type: 'checkbox', id, role: 'switch' }); input.checked = !!value;
  const wrap = h('label', { class: 'ctl ctl-toggle', for: id }, h('span', { class: 'ctl-name' }, label, helpBtn(parent, label, hint), hint ? h('small', { text: hint }) : null), input, h('i', { class: 'sw', 'aria-hidden': 'true' }));
  input.addEventListener('change', () => onChange && onChange(input.checked));
  parent.append(wrap);
  return { el: wrap, input, set(v) { input.checked = !!v; } };
}

export function select(parent, { id, label, options, value, onChange, hint }) {
  id = id || 'se' + idn++;
  const s = h('select', { id }, options.map(([v, t]) => h('option', { value: v, text: t })));
  s.value = value;
  s.addEventListener('change', () => onChange && onChange(s.value));
  const wrap = h('div', { class: 'ctl ctl-select' }, h('span', { class: 'ctl-name' }, h('label', { for: id, text: label }), helpBtn(parent, label, hint)), s);
  parent.append(wrap);
  return { el: wrap, input: s, set(v) { s.value = v; } };
}

export function segmented(parent, { id, label, options, value, onChange, hint }) {
  id = id || 'sg' + idn++;
  // One Tab stop for the group; the arrow keys move between the choices and Enter or Space picks one.
  const wrap = h('div', { class: 'ctl ctl-seg', role: 'radiogroup', focusgroup: 'radiogroup nomemory', 'aria-label': label });
  if (label) wrap.append(h('span', { class: 'ctl-name' }, h('span', { class: 'ctl-label', text: label }), helpBtn(parent, label, hint)));
  const row = h('div', { class: 'seg' });
  const btns = options.map(([v, t]) => {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), id: `${id}-${v}`, text: t });
    b.addEventListener('click', () => { set(v); onChange && onChange(v); });
    row.append(b); return [v, b];
  });
  const set = (v) => btns.forEach(([k, b]) => { b.setAttribute('aria-checked', String(k === v)); b.toggleAttribute('focusgroupstart', k === v); });
  set(value);
  wrap.append(row); parent.append(wrap);
  return { el: wrap, set };
}

export function color(parent, { id, label, value, onInput, onChange, hint }) {
  id = id || 'co' + idn++;
  const input = h('input', { type: 'color', id, value });
  const code = h('code', { text: value.toUpperCase() });
  input.addEventListener('input', () => { code.textContent = input.value.toUpperCase(); onInput && onInput(input.value); });
  input.addEventListener('change', () => onChange && onChange(input.value));
  const wrap = h('label', { class: 'ctl ctl-color', for: id }, h('span', { class: 'ctl-name' }, label, helpBtn(parent, label, hint)), h('span', { class: 'co' }, code, input));
  parent.append(wrap);
  return { el: wrap, input, set(v) { input.value = v; code.textContent = v.toUpperCase(); } };
}

export function button(parent, { label, ic, onClick, kind = '', title, id }) {
  const b = h('button', { type: 'button', class: `btn ${kind}`, title, id, html: (ic ? icon(ic) : '') + (label ? `<span>${label}</span>` : '') });
  b.addEventListener('click', onClick);
  parent && parent.append(b);
  return b;
}

export function row(parent, cls = '') { const r = h('div', { class: 'row ' + cls }); parent.append(r); return r; }

// Notifications. One element in the top layer (so it also shows above an open dialog's backdrop), with a Close
// button. Plain messages leave after a few seconds unless the pointer or keyboard focus is on them; errors stay
// until closed. Every message is also kept in the Help panel under Recent messages.
let toastTimer;
const hasPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
const toastLog = [];
export function toast(msg, kind = '') {
  const t = document.getElementById('toast'), m = document.getElementById('toast-msg');
  toastLog.unshift({ msg, kind }); toastLog.length = Math.min(toastLog.length, 20);
  const log = document.getElementById('toast-log');
  if (log) { log.replaceChildren(...toastLog.map((x) => h('li', { class: x.kind, text: x.msg }))); document.getElementById('help-log').hidden = false; }
  // While a modal dialog is open the page behind it is out of reach: the dialog shows the message itself.
  const modal = document.querySelector('dialog:modal'), inDialog = modal && modal.querySelector('[role="status"]');
  if (inDialog) { inDialog.textContent = msg; clearTimeout(inDialog.t); inDialog.t = setTimeout(() => { inDialog.textContent = ''; }, 4000); return; }
  if (modal) return;
  m.textContent = msg;
  if (document.ariaNotify) { m.removeAttribute('role'); document.ariaNotify(msg); }
  const hide = () => { t.className = 'toast ' + kind; setTimeout(() => { if (!t.classList.contains('show') && hasPopover && t.matches(':popover-open')) t.hidePopover(); }, 240); };
  if (hasPopover && !t.matches(':popover-open')) t.showPopover();
  t.className = 'toast ' + kind; void t.offsetWidth; // start from the hidden state so it fades in
  t.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  if (kind === 'error') return; // stays until closed
  const tick = () => { if (t.matches(':hover') || t.contains(document.activeElement)) toastTimer = setTimeout(tick, 1500); else hide(); };
  toastTimer = setTimeout(tick, 4000);
}
document.getElementById('toast-x')?.addEventListener('click', () => {
  const t = document.getElementById('toast');
  clearTimeout(toastTimer); t.classList.remove('show');
  if (!hasPopover) return; // without the Popover API the class alone hides it
});

export const fmt = {
  n: (d) => (v) => (+v).toFixed(d),
  m: (v) => `${(+v).toFixed(2)} m`,
  deg: (v) => `${Math.round(v)}°`,
  pct: (v) => `${Math.round(v * 100)}%`,
  mm: (v) => `${Math.round(v)} mm`,
  cm: (v) => `${Math.round(v * 100)} cm`,
  ev: (v) => `${v > 0 ? '+' : ''}${(+v).toFixed(1)} EV`,
  k: (v) => `${Math.round(v / 50) * 50} K`,
  time: (v) => { const hh = Math.floor(v), mm = Math.round((v - hh) * 60); return `${String(hh).padStart(2, '0')}:${String(mm === 60 ? 59 : mm).padStart(2, '0')}`; },
  day: (v) => { const d = new Date(Date.UTC(2026, 0, 1) + (v - 1) * 864e5); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); },
  lat: (v) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? 'N' : 'S'}`,
  int: (v) => `${Math.round(v).toLocaleString()}`,
};
