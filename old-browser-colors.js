/*
 * color-mix() for browsers that don't have it (before Chrome 111 / Safari 16.2), such as the
 * kitchen photo frame, which can't be upgraded past Chrome 106. Every other browser stops at
 * the first line, so nothing changes there.
 *
 * A plain fallback declaration in styles.css wouldn't work: a value containing var() is only
 * found to be invalid after the earlier declaration has already lost. So each color-mix() is
 * replaced, in its own rule, by a variable worked out from the current theme's colours.
 *
 * Colours that differ per element (--owner-color) can't be worked out once for the page;
 * strong mixes become the plain colour, faint ones their background, and text the normal
 * text colour (always readable).
 */
(function () {
  'use strict';
  if (window.CSS && CSS.supports('color', 'color-mix(in srgb, red, blue)')) return;

  const MIX = /color-mix\(in srgb,\s*((?:var\([^()]*\)|[^(),])+),\s*((?:var\([^()]*\)|[^(),])+)\)/g;
  const root = document.documentElement;
  const mixes = new Map();

  function part(text) {
    const match = text.trim().match(/^(.*?)(?:\s+([\d.]+)%)?$/);
    return { color: match[1], percent: match[2] === undefined ? null : Number(match[2]) };
  }

  function replace(whole, first, second) {
    const a = part(first);
    const b = part(second);
    if (/--owner-color/.test(first)) {
      return a.percent >= 50 && !/--text-color/.test(b.color) ? a.color : b.color;
    }
    if (a.percent === null && b.percent === null) a.percent = 50;
    if (a.percent === null) a.percent = 100 - b.percent;
    if (b.percent === null) b.percent = 100 - a.percent;
    if (!mixes.has(whole)) mixes.set(whole, { name: `--mix-${mixes.size + 1}`, a, b });
    return `var(${mixes.get(whole).name})`;
  }

  function rewrite(rules) {
    for (const rule of rules) {
      if (rule.cssRules) rewrite(rule.cssRules);
      if (rule.style && rule.style.cssText.includes('color-mix(')) {
        rule.style.cssText = rule.style.cssText.replace(MIX, replace);
      }
    }
  }

  // The browser turns any colour (names, variables, rgba) into plain numbers.
  const probe = document.createElement('i');
  probe.style.display = 'none';
  function resolve(color) {
    probe.style.color = '';
    probe.style.color = color;
    const [r, g, b, alpha = 1] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
    return { rgb: [r, g, b], alpha };
  }

  function mix({ a, b }) {
    const total = a.percent + b.percent;
    const one = resolve(a.color);
    const two = resolve(b.color);
    const oneShare = (a.percent / total) * one.alpha;
    const twoShare = (b.percent / total) * two.alpha;
    const alpha = oneShare + twoShare;
    const rgb = one.rgb.map((value, index) =>
      alpha ? Math.round((value * oneShare + two.rgb[index] * twoShare) / alpha) : 0
    );
    return `rgba(${rgb.join(', ')}, ${+(alpha * Math.min(1, total / 100)).toFixed(4)})`;
  }

  function apply() {
    root.append(probe);
    const values = [...mixes.values()].map((entry) => [entry.name, mix(entry)]);
    probe.remove();
    values.forEach(([name, value]) => root.style.setProperty(name, value));
  }

  const sheet = [...document.styleSheets].find((item) => /\/styles\.css/.test(item.href || ''));
  if (!sheet) throw new Error('old-browser-colors.js must come after styles.css');
  rewrite(sheet.cssRules);
  apply();
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ['class'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
})();
