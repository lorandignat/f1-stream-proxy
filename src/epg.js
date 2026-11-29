function xmlEscape(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function toXmltvDate(d) {
  if (!d) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())} +0000`;
}

// Jellyfin's guide grid starts at round time slots (usually on the hour / half
// hour). A programme that starts at "now" (e.g. 14:08:57) leaves the current
// slot empty, which looks like a broken guide. Align to 3-hour blocks and
// extend beyond the current time so there is always a programme in the grid.
function blockStart(d) {
  const x = new Date(d.getTime());
  x.setUTCMinutes(0, 0, 0);
  x.setUTCHours(x.getUTCHours() - (x.getUTCHours() % 3));
  return x;
}

const HOUR_MS = 60 * 60 * 1000;
const BLOCK_MS = 3 * HOUR_MS;

function programmesFor(channel, now) {
  const from = blockStart(now); // aligned to the slot the guide starts at
  const until = new Date(from.getTime() + 24 * HOUR_MS);
  const clamp = (d) => (d < from ? from : d > until ? until : d);

  const out = [];
  const realStart = toDate(channel.scheduleStart);
  const realEnd = toDate(channel.scheduleEnd);
  if (realStart && realEnd && realEnd > realStart) {
    const start = clamp(realStart);
    const stop = clamp(realEnd);
    if (stop > start) {
      out.push({ start, stop, title: channel.title });
    }
  }

  for (let t = new Date(from.getTime()); t < until; t = new Date(t.getTime() + BLOCK_MS)) {
    const stop = new Date(Math.min(t.getTime() + BLOCK_MS, until.getTime()));
    const overlaps = out.some((p) => t < p.stop && stop > p.start);
    if (!overlaps) {
      out.push({ start: t, stop, title: channel.title });
    }
  }

  return out.sort((a, b) => a.start - b.start);
}

export function buildEpg(channels, origin) {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv generator-info-name="f1-stream-proxy">'];
  for (const ch of channels) {
    lines.push(`  <channel id="${xmlEscape(ch.id)}">`);
    lines.push(`    <display-name>${xmlEscape(ch.title)}</display-name>`);
    if (ch.logo) lines.push(`    <icon src="${xmlEscape(ch.logo)}" />`);
    lines.push('  </channel>');
  }
  const now = new Date();
  for (const ch of channels) {
    for (const p of programmesFor(ch, now)) {
      const start = toXmltvDate(p.start);
      const stop = toXmltvDate(p.stop);
      lines.push(`  <programme start="${start}" stop="${stop}" channel="${xmlEscape(ch.id)}">`);
      lines.push(`    <title>${xmlEscape(p.title || ch.title)}</title>`);
      if (ch.description) lines.push(`    <desc>${xmlEscape(ch.description)}</desc>`);
      lines.push(`    <category>Motorsport</category>`);
      lines.push('    <live />');
      if (ch.logo) lines.push(`    <icon src="${xmlEscape(ch.logo)}" />`);
      lines.push('  </programme>');
    }
  }
  lines.push('</tv>');
  return lines.join('\n') + '\n';
}
