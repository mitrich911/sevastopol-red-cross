import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trapTabTarget, handleTrapKey, focusFirstAvailable } from '../src/lib/focusTrap.ts';

test('Tab on last element wraps to first', () => {
  assert.equal(trapTabTarget(5, 4, false), 0);
});

test('Shift+Tab on first element wraps to last', () => {
  assert.equal(trapTabTarget(5, 0, true), 4);
});

test('Tab inside the dialog uses default movement', () => {
  assert.equal(trapTabTarget(5, 2, false), null);
  assert.equal(trapTabTarget(5, 2, true), null);
});

test('focus outside the dialog is pulled in', () => {
  assert.equal(trapTabTarget(5, -1, false), 0);
  assert.equal(trapTabTarget(5, -1, true), 4);
});

test('empty dialog yields no target', () => {
  assert.equal(trapTabTarget(0, -1, false), null);
});

// --- Behavioural simulation of the menu -------------------------------------------------
// A minimal document model: elements in DOM order, a focus pointer, browser-default Tab
// movement over rendered elements, and the same wiring Layout.tsx uses (open -> focus close
// button, keydown -> handleTrapKey on the panel items, close -> focusFirstAvailable).
function createMenu({ burgerVisible = true } = {}) {
  const doc = { active: null };
  const mk = (name, visible = true) => ({ name, visible, focus() { doc.active = this; } });
  const logo = mk('logo');
  const burger = mk('burger', burgerVisible);
  const main = [mk('main-link-1'), mk('main-link-2')];
  // DOM order as in Layout.tsx (checked below): header (logo, burger), drawer panel, then main content.
  const panel = [mk('close'), mk('drawer-home'), mk('drawer-services'), mk('drawer-apply'), mk('size-normal'), mk('contrast')];
  const dom = [logo, burger, ...panel, ...main];
  const state = { open: false };

  const isAvailable = (el) => el.visible;
  const api = {
    doc, dom, panel, burger, logo, state,
    open() {
      state.open = true;
      burger.focus();
      panel[0].focus(); // effect on open
    },
    close() {
      state.open = false;
      focusFirstAvailable([burger, logo], isAvailable); // effect on close
    },
    press(key, shiftKey = false) {
      const e = { key, shiftKey, prevented: false, preventDefault() { this.prevented = true; } };
      if (key === 'Escape') return this.close(), e;
      if (!state.open) return e;
      if (handleTrapKey(e, panel, doc.active)) return e;
      // Browser default: move to next/previous rendered element in DOM order.
      const order = dom.filter((el) => el.visible && (!panel.includes(el) || state.open));
      const i = order.indexOf(doc.active);
      const next = order[(i + (shiftKey ? -1 : 1) + order.length) % order.length];
      next.focus();
      return e;
    },
  };
  return api;
}

test('opening the menu moves focus to the close button inside the dialog', () => {
  const m = createMenu();
  m.open();
  assert.equal(m.doc.active.name, 'close');
  assert.ok(m.panel.includes(m.doc.active));
});

test('Tab from the last dialog element wraps to the close button (first in DOM order)', () => {
  const m = createMenu();
  m.open();
  m.panel.at(-1).focus();
  const e = m.press('Tab');
  assert.equal(e.prevented, true);
  assert.equal(m.doc.active.name, 'close');
});

test('Shift+Tab from the close button wraps to the last dialog element, not the page', () => {
  const m = createMenu();
  m.open();
  const e = m.press('Tab', true);
  assert.equal(e.prevented, true);
  assert.equal(m.doc.active.name, 'contrast');
});

test('Tab / Shift+Tab walk the dialog in DOM order and never leave it', () => {
  const m = createMenu();
  m.open();
  const seen = [];
  for (let i = 0; i < m.panel.length * 2; i++) {
    m.press('Tab');
    seen.push(m.doc.active.name);
    assert.ok(m.panel.includes(m.doc.active));
  }
  assert.deepEqual(seen.slice(0, m.panel.length), ['drawer-home', 'drawer-services', 'drawer-apply', 'size-normal', 'contrast', 'close']);
  for (let i = 0; i < m.panel.length * 2; i++) {
    m.press('Tab', true);
    assert.ok(m.panel.includes(m.doc.active));
  }
});

test('focus that escaped to the page is pulled back into the dialog', () => {
  const m = createMenu();
  m.open();
  const page = m.dom.find((el) => el.name === 'main-link-1');
  page.focus(); // page content
  m.press('Tab');
  assert.equal(m.doc.active.name, 'close');
  page.focus();
  m.press('Tab', true);
  assert.equal(m.doc.active.name, 'contrast');
});

test('closing via the close button, Escape returns focus to the opener', () => {
  const m = createMenu();
  m.open();
  m.close();
  assert.equal(m.doc.active, m.burger);
  m.open();
  m.press('Escape');
  assert.equal(m.doc.active, m.burger);
});

test('opener hidden while open (>=1300px, large text switched to normal): focus falls back to a rendered element', () => {
  const m = createMenu();
  m.open();
  m.burger.visible = false; // CSS now hides the burger
  m.close();
  assert.equal(m.doc.active, m.logo);
});

// --- Contract with the real component ----------------------------------------------------
// The model above cannot notice a broken Layout.tsx, and this repo has no DOM/React test
// dependencies installed (no jsdom, no browser). So these checks read Layout.tsx and assert the
// wiring and DOM order that the model relies on.
const layout = readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8');
const at = (s) => {
  const i = layout.indexOf(s);
  assert.notEqual(i, -1, `Layout.tsx must contain: ${s}`);
  return i;
};

test('Layout DOM order: header (burger) < drawer dialog < main', () => {
  assert.ok(at('ref={burgerRef}') < at('id="mobile-menu"'));
  assert.ok(at('id="mobile-menu"') < at('<main id="main">'));
});

test('Layout: close button is the first focusable inside the dialog panel', () => {
  const panel = at('role="dialog"');
  const close = at('ref={closeRef}');
  assert.ok(close > panel);
  // Between the dialog opening tag and the close button only the close button's own tag may appear.
  const tags = layout.slice(panel, close).match(/<[A-Za-z]+/g) ?? [];
  assert.deepEqual(tags, ['<button'], 'nothing focusable may precede the close button');
  assert.match(layout, /aria-modal="true"/);
  assert.match(layout, /ref=\{closeRef\}[\s\S]*?onClick=\{\(\) => setOpen\(false\)\}/);
});

test('Layout: Tab trap is wired to a keydown listener scoped to the open dialog', () => {
  assert.match(layout, /import \{[^}]*FOCUSABLE[^}]*handleTrapKey[^}]*\} from '..\/lib\/focusTrap'/);
  assert.match(layout, /addEventListener\('keydown', onKey\)/);
  assert.match(layout, /removeEventListener\('keydown', onKey\)/);
  assert.match(layout, /e\.key !== 'Tab' \|\| !open \|\| !panelRef\.current/);
  assert.match(layout, /panelRef\.current\.querySelectorAll<HTMLElement>\(FOCUSABLE\)/);
  assert.match(layout, /handleTrapKey\(e, items, document\.activeElement\)/);
  assert.match(layout, /ref=\{panelRef\}/);
  assert.match(layout, /\}, \[open\]\);/);
});

test('Layout: focus moves to close on open and back to the opener on close', () => {
  assert.match(layout, /if \(open\) \{[\s\S]*?closeRef\.current\?\.focus\(\)/);
  assert.match(layout, /focusFirstAvailable\(\[burgerRef\.current, logoRef\.current\]/);
  assert.match(layout, /aria-expanded=\{open\}/);
});

test('Layout: closed drawer controls are removed from the tab order', () => {
  assert.equal((layout.match(/tabIndex=\{open \? 0 : -1\}/g) ?? []).length >= 5, true);
});

test('focusFirstAvailable returns null when nothing is available', () => {
  assert.equal(focusFirstAvailable([null, { focus() {} }], () => false), null);
});
