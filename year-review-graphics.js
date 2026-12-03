/* Compact data graphics alongside the annual review's narrative cards. */
(() => {
  'use strict';

  const tones = new Set(['violet', 'gold', 'rose', 'mint']);
  const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const pct = value => `${(value * 100).toFixed(3)}%`;
  const describe = (label, values) => label ? `${label}. ${values}` : '';

  function graphic(kind, body, label, color) {
    const tone = tones.has(color) ? color : 'violet';
    const accessibility = label ? `role="img" aria-label="${escape(label)}"` : 'aria-hidden="true"';
    return `<figure class="year-graphic year-graphic--${kind}" data-color="${tone}" ${accessibility}>${body}</figure>`;
  }

  function spark(values, {label = '', color = 'violet', zero = false, unit = ''} = {}) {
    if (!Array.isArray(values)) return '';
    const known = values.filter(finite);
    if (!known.length) return '';

    const width = 300;
    const height = 68;
    const inset = 8;
    const low = Math.min(...known, ...(zero ? [0] : []));
    const high = Math.max(...known, ...(zero ? [0] : []));
    const bottom = height - inset;
    const segments = [];
    let active = [];

    values.forEach((value, index) => {
      if (!finite(value)) {
        if (active.length) segments.push(active);
        active = [];
        return;
      }
      const x = values.length === 1 ? width / 2 : inset + index * (width - 2 * inset) / (values.length - 1);
      const y = low === high ? height / 2 : bottom - (value - low) * (height - 2 * inset) / (high - low);
      active.push([x, y]);
    });
    if (active.length) segments.push(active);

    const point = ([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`;
    const last = segments.at(-1).at(-1);
    const mark = ([x, y]) => `<circle class="year-graphic-spark-point" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3.5"/>`;
    const strokes = segments.map(segment => {
      if (segment.length === 1) return segment[0] === last ? '' : mark(segment[0]);
      const line = segment.map(point).join(' ');
      const area = `${point([segment[0][0], bottom])} ${line} ${point([segment.at(-1)[0], bottom])}`;
      return `<polygon class="year-graphic-spark-fill" points="${area}"/><polyline class="year-graphic-spark-line" points="${line}" vector-effect="non-scaling-stroke"/>`;
    }).join('');
    const drawing = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${strokes}${mark(last)}</svg>`;
    const format = value => `${number.format(value)}${unit}`;
    const range = `Минимум ${format(Math.min(...known))}, максимум ${format(Math.max(...known))}. Последнее значение ${format(known.at(-1))}.`;
    const gaps = known.length < values.length ? ` Пропуски: ${number.format(values.length - known.length)}.` : '';
    return graphic('spark', drawing, describe(label, range + gaps), color);
  }

  function meter(value, total, {label = '', color = 'gold'} = {}) {
    if (!finite(value) || !finite(total) || total <= 0 || value < 0 || value > total) return '';
    const share = value / total;
    const track = `<div class="year-graphic-meter-track"><span style="width:${pct(share)}"></span></div>`;
    return graphic('meter', track,
      describe(label, `${number.format(value)} из ${number.format(total)}, ${number.format(share * 100)}%.`), color);
  }

  function comparison(values, {label = '', names = [], unit = '', color = 'violet'} = {}) {
    if (!Array.isArray(values) || !values.some(finite)) return '';
    const known = values.filter(finite);
    const low = Math.min(0, ...known);
    const high = Math.max(0, ...known);
    const span = high - low || 1;
    const zero = -low / span;
    const scale = value => (value - low) / span;
    const descriptions = [];
    const rows = values.map((value, index) => {
      const name = names[index] ?? String(index + 1);
      const display = finite(value) ? `${number.format(value)}${unit}` : '—';
      descriptions.push(`${name}: ${display}`);
      const fill = finite(value)
        ? `<i style="left:${pct(Math.min(zero, scale(value)))};width:${pct(Math.abs(scale(value) - zero))}"></i>`
        : '';
      return `<div class="year-graphic-comparison-row">
        <span>${escape(name)}</span>
        <div class="year-graphic-comparison-track" style="--year-graphic-origin:${pct(zero)}">${fill}</div>
        <b>${escape(display)}</b>
      </div>`;
    }).join('');
    return graphic('comparison', rows, describe(label, descriptions.join('. ') + '.'), color);
  }

  function diverge(team, field, {label = '', names = ['Команда', 'Поле'], color = 'violet'} = {}) {
    if (![team, field].every(value => finite(value) && value >= 0 && value <= 1)) return '';
    const first = names[0] ?? 'Команда';
    const second = names[1] ?? 'Поле';
    const format = value => `${number.format(value * 100)}%`;
    const drawing = `<div class="year-graphic-gauge">
      <div class="year-graphic-gauge-track"></div>
      <div class="year-graphic-gauge-gap" style="left:${pct(Math.min(team, field))};width:${pct(Math.abs(team - field))}"></div>
      <div class="year-graphic-gauge-dot" style="left:${pct(team)}"></div>
      <div class="year-graphic-gauge-dot year-graphic-gauge-dot--field" style="left:${pct(field)}"></div>
    </div>
    <div class="year-graphic-gauge-key"><span>${escape(first)} <b>${format(team)}</b></span><span>${escape(second)} <b>${format(field)}</b></span></div>`;
    return graphic('gauge', drawing, describe(label, `${first}: ${format(team)}. ${second}: ${format(field)}.`), color);
  }

  const symbols = {
    calendar: '▦', games: '▦', medal: '★', best: '★', trophy: '★', people: '●●', team: '●●', roster: '●●',
    topics: '✦', theme: '✦', question: '?', questions: '?', time: '◷', rhythm: '◷', progress: '↗',
    form: '↗', chart: '▤', range: '↔', format: '▤', positions: '▤', empty: '○'
  };

  function icons(kind, {label = '', color = 'violet'} = {}) {
    const symbol = Object.hasOwn(symbols, kind) ? symbols[kind] : '✦';
    return graphic('icon', `<div class="year-graphic-icon-disc">${symbol}</div>`, label, color);
  }

  window.SamuraiYearGraphics = {spark, meter, comparison, diverge, icons};
})();
