import { slopeBands } from './presentation';
import type { CourseProfile } from './course-profile';
import type { RaceCardContent, RaceCardStop } from './race-card';

const htmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => htmlEscapes[char]!);
const paragraphHtml = (className: string, text: string | null) =>
  text ? `<p class="${className}">${escapeHtml(text)}</p>` : '';
const bold = (text: string) => `<b>${escapeHtml(text)}</b>`;
const section = (heading: string, body: string, headingClass = 'heading') =>
  `<section><h2 class="${headingClass}">${escapeHtml(heading)}</h2>${body}</section>`;

export const raceCardFileName = (title: string) => {
  const slug = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'race'}-race-card.html`;
};

const percentStyle = (properties: Record<string, number | null>) =>
  Object.entries(properties)
    .map(([name, value]) => `${name}:${value}%`)
    .join(';');

function profileHtml(profile: CourseProfile) {
  const pins = profile.pins
    .map(
      (pin) =>
        `<span class="pin${pin.filled ? ' solid' : ''}" style="${percentStyle({ left: pin.leftPercent })}">${escapeHtml(pin.label)}</span>`,
    )
    .join('');
  const yAxis = profile.elevationTicks
    .map(
      (tick) =>
        `<span style="${percentStyle({ top: tick.topPercent })}">${escapeHtml(tick.label)}</span>`,
    )
    .join('');
  const grid = profile.elevationTicks
    .map(
      (tick) =>
        `<line class="grid" x1="0" x2="100" y1="${tick.topPercent}" y2="${tick.topPercent}"/>`,
    )
    .join('');
  const stationMarks = profile.pins
    .map(
      (pin) =>
        `<i class="vline" style="${percentStyle({ left: pin.leftPercent })}"></i>${pin.topPercent === null ? '' : `<i class="dot" style="${percentStyle({ left: pin.leftPercent, top: pin.topPercent })}"></i>`}`,
    )
    .join('');
  const band = profile.slopeBands
    .map(
      (run) =>
        `<rect class="slope-${run.band}" x="${run.leftPercent}" width="${run.widthPercent}" y="0" height="10"/>`,
    )
    .join('');
  const xAxis = profile.distanceTicks
    .map(
      (tick) =>
        `<span style="${percentStyle({ left: tick.leftPercent })}">${escapeHtml(tick.label)}</span>`,
    )
    .join('');
  const legend = `<span>${escapeHtml(slopeBands[0]!.name)}</span>${slopeBands.map((item) => `<i class="slope-${item.key}"></i>`).join('')}<span>${escapeHtml(slopeBands.at(-1)!.name)}</span>`;
  return `<figure class="profile" role="img" aria-label="${escapeHtml(profile.description)}"><p class="profile-title">${escapeHtml(profile.summary)}</p><div class="frame" aria-hidden="true"><div class="lane">${pins}</div><div class="yaxis">${yAxis}</div><div class="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none">${grid}<path class="area" d="${profile.areaPath}"/><path class="line" d="${profile.linePath}"/></svg>${stationMarks}</div><svg class="band" viewBox="0 0 100 10" preserveAspectRatio="none">${band}</svg><div class="xaxis">${xAxis}</div><div class="legend">${legend}</div></div></figure>`;
}

function stopHtml(stop: RaceCardStop) {
  const edge = stop.marker === 'S' || stop.marker === 'F';
  const action =
    stop.action || stop.notices.length
      ? `<p class="action">${escapeHtml(stop.action)}${stop.notices.map((notice) => `<span class="badge">${escapeHtml(notice)}</span>`).join('')}</p>`
      : '';
  const carried = stop.carried.length
    ? `<div class="carry"><span class="carry-label">Leave with</span><ul class="chips">${stop.carried
        .map(({ amount, name }) => {
          const over = stop.overCapacity && name === 'water';
          return `<li${over ? ' class="over"' : ''}>${bold(amount)} ${escapeHtml(name)}${over ? ', over capacity' : ''}</li>`;
        })
        .join('')}</ul></div>`
    : '';
  const cutoff = stop.cutoff
    ? `<p class="cutoff${stop.cutoffMissed ? ' late' : ''}">Cutoff ${bold(stop.cutoff.time)}${stop.cutoff.margin ? ` · ${bold(stop.cutoff.margin)}` : ''}</p>`
    : '';
  return `<li class="node"><span class="marker${edge ? ' solid' : ''}">${escapeHtml(stop.marker)}</span><div><div class="stop-head"><h3>${escapeHtml(stop.name)}${stop.distanceLabel ? `<span class="km">${escapeHtml(stop.distanceLabel)}</span>` : ''}</h3>${stop.time ? `<span class="time">${escapeHtml(stop.time)}</span>` : ''}</div>${action}${carried}${cutoff}</div></li>`;
}

const legHtml = (text: string | null) =>
  `<li class="leg"${text ? '' : ' aria-hidden="true"'}><span>${escapeHtml(text ?? '')}</span></li>`;
const noteHtml = (title: string, text: string) =>
  `<li class="node"><span class="marker dot"></span><p class="note">${bold(title)}${escapeHtml(text)}</p></li>`;

function routeHtml(card: RaceCardContent) {
  const stops = card.stops.flatMap((stop, index) => [
    ...(index > 0 ? [legHtml(card.stops[index - 1]!.nextLeg)] : []),
    stopHtml(stop),
  ]);
  return `<ol class="route">${[
    ...(card.breakfast ? [noteHtml('Breakfast', card.breakfast), legHtml(null)] : []),
    ...stops,
    ...(card.recovery ? [legHtml(null), noteHtml('Recovery', card.recovery)] : []),
  ].join('')}</ol>`;
}

function foodHtml(card: RaceCardContent) {
  const rates = card.foodRates.length
    ? `<dl class="rates">${card.foodRates.map(({ label, value }) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>`
    : '';
  const schedule = card.foodSchedule.length
    ? `<ul class="schedule">${card.foodSchedule.map(({ name, rate }) => `<li><span>${escapeHtml(name)}</span><span>${escapeHtml(rate)}</span></li>`).join('')}</ul>`
    : '';
  return rates || schedule ? section('Food, per hour', rates + schedule) : '';
}

function gearHtml(card: RaceCardContent) {
  return card.gear.length
    ? section(
        'Gear',
        `<ul class="gear">${card.gear
          .map(
            (item) =>
              `<li><span class="box" aria-hidden="true">${item.packed ? '✓' : ''}</span><span><span class="sr-only">${item.packed ? 'Packed: ' : 'Not packed: '}</span>${escapeHtml(item.name)}${item.mandatory ? ' · <b>Mandatory</b>' : ''}</span>${item.where ? `<small>${escapeHtml(item.where)}</small>` : ''}</li>`,
          )
          .join('')}</ul>`,
      )
    : '';
}

const cardStyles = `
:root{color-scheme:light dark;--text:#1b1b1b;--muted:#5c5c5c;--faint:#8a8a8a;--line:#d4d4d4;--page:#fff;--raised:#f1f1f1;--danger:#b3261e;--review:#fff3cd;--down-steep:#3667a5;--down:#63a2cf;--flat:#84938a;--up:#b79b24;--up-steep:#b6385c}
@media (prefers-color-scheme:dark){:root{--text:#f2f2f2;--muted:#a8a8a8;--faint:#777;--line:#3a3a3a;--page:#111;--raised:#1d1d1d;--danger:#ff8a80;--review:#3b3000;--down-steep:#5789c9;--down:#78b5de;--flat:#93a49a;--up:#c3aa4f;--up-steep:#cc5e7e}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--text);font:16px/1.45 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px;overflow-wrap:anywhere}
h1,h2,h3,p,dl,dd,figure{margin:0}
h1{font-size:22px}
.date,.stamp,.foot{margin-top:4px;font-size:13px;color:var(--muted)}
.review{margin:16px 0;padding:8px 12px;border:1px solid var(--line);background:var(--review)}
.label{margin-top:24px;font-size:13px;font-weight:500;color:var(--muted)}
.finish{margin-top:6px;font-size:clamp(56px,16vw,88px);font-weight:620;letter-spacing:-.05em;line-height:1;font-variant-numeric:proportional-nums}
.finish.missing{font-size:32px;letter-spacing:-.03em}
.sub,.warning,.assumption{margin-top:12px;font-size:14px;color:var(--muted)}
.sub b,.cutoff b{color:var(--text);font-weight:600}
.assumption{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:13px}
.chip{display:inline-flex;align-items:center;height:24px;padding:0 9px;border:1px solid var(--line);border-radius:6px;background:var(--raised);color:var(--text);font-size:12px;font-weight:600;white-space:nowrap}
.profile{--gutter:54px;margin-top:28px;padding-right:10px}
.profile-title{margin-bottom:10px;font-size:12px;color:var(--muted)}
.frame{display:grid;grid-template-columns:var(--gutter) minmax(0,1fr);grid-template-rows:28px 120px 14px auto auto}
.lane{grid-column:2;grid-row:1;position:relative}
.pin{position:absolute;top:6px;z-index:1;display:grid;place-items:center;width:20px;height:20px;margin-left:-10px;border:1.5px solid var(--muted);border-radius:50%;background:var(--page);font-size:10.5px;font-weight:650;line-height:1}
.pin.solid,.marker.solid{background:var(--text);border-color:var(--text);color:var(--page)}
.yaxis{grid-column:1;grid-row:2;position:relative}
.yaxis span{position:absolute;right:8px;transform:translateY(-50%);font-size:11px;color:var(--muted);white-space:nowrap}
.plot{grid-column:2;grid-row:2;position:relative}
.plot svg{display:block;width:100%;height:100%;overflow:visible}
.grid{stroke:var(--line);stroke-width:1;stroke-dasharray:2 5;vector-effect:non-scaling-stroke}
.area{fill:var(--raised)}
.line{fill:none;stroke:var(--text);stroke-width:1.5;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.vline{position:absolute;top:0;bottom:0;width:0;border-left:1px dotted var(--muted)}
.dot{position:absolute;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;background:var(--text);box-shadow:0 0 0 2px var(--page)}
.band{grid-column:2;grid-row:3;align-self:end;display:block;width:100%;height:10px;border-radius:3px;overflow:hidden}
.band rect{stroke:var(--page);stroke-width:1;vector-effect:non-scaling-stroke}
.xaxis{grid-column:2;grid-row:4;position:relative;height:22px;margin-top:6px}
.xaxis span{position:absolute;transform:translateX(-50%);font-size:11px;color:var(--muted);white-space:nowrap}
.xaxis span:first-child{transform:none}
.legend{grid-column:2;grid-row:5;display:flex;align-items:center;gap:4px;margin-top:4px;font-size:11px;color:var(--muted)}
.legend span:first-child{margin-right:4px}.legend span:last-child{margin-left:4px}
.legend i{width:14px;height:8px;border-radius:2px}
.slope-down-steep{background:var(--down-steep);fill:var(--down-steep)}
.slope-down{background:var(--down);fill:var(--down)}
.slope-flat{background:var(--flat);fill:var(--flat)}
.slope-up{background:var(--up);fill:var(--up)}
.slope-up-steep{background:var(--up-steep);fill:var(--up-steep)}
section{margin-top:28px;padding-top:24px;border-top:1px solid var(--line)}
.heading{margin-bottom:12px;font-size:13px;font-weight:600;color:var(--muted)}
.long-text{font-size:15px;line-height:1.6;white-space:pre-wrap}
.route{margin:0;padding:0;list-style:none;position:relative}
.route::before{content:'';position:absolute;left:13px;top:14px;bottom:14px;width:2px;background:var(--line)}
.node,.leg{position:relative;display:grid;grid-template-columns:28px minmax(0,1fr);column-gap:14px}
.node{padding-bottom:6px}
.marker{z-index:1;display:grid;place-items:center;width:28px;height:28px;border:1.5px solid var(--muted);border-radius:50%;background:var(--page);font-size:12px;font-weight:650}
.marker.dot{position:static;width:10px;height:10px;margin:9px;border:0;border-radius:50%;background:var(--faint);box-shadow:0 0 0 4px var(--page)}
.leg>span{grid-column:2;display:block;min-height:12px;padding-bottom:8px;font-size:12px;color:var(--muted)}
.stop-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 16px;min-height:28px;padding-top:3px}
.stop-head h3{font-size:16px;font-weight:600;line-height:1.4}
.km{margin-left:8px;font-size:14px;font-weight:400;color:var(--muted);white-space:nowrap}
.time{font-size:16px;font-weight:600;white-space:nowrap}
.action{margin-top:2px;font-size:14px}
.badge{display:inline-block;margin-left:8px;padding:0 7px;border:1px solid var(--muted);border-radius:5px;font-size:11px;font-weight:600;line-height:18px;vertical-align:1px}
.carry{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;margin-top:8px}
.carry-label{margin-right:2px;font-size:12px;color:var(--muted)}
.chips{display:contents;list-style:none}
.chips li{display:inline-flex;align-items:baseline;gap:4px;padding:2px 8px;border:1px solid transparent;border-radius:6px;background:var(--raised);font-size:13px;line-height:1.5}
.chips li.over{border-color:var(--danger);color:var(--danger);font-weight:600}
.cutoff{margin-top:8px;font-size:13px;color:var(--muted)}
.cutoff.late,.cutoff.late b{color:var(--danger);font-weight:650;text-decoration:underline;text-underline-offset:3px}
.note{min-height:28px;padding-top:3px;font-size:14px;white-space:pre-wrap}
.note b{margin-right:8px;font-weight:600}
.cues,.schedule{display:grid;gap:10px;margin:0;padding:0;list-style:none;font-size:14px}
.cues li{display:grid;grid-template-columns:minmax(0,1fr);gap:4px 20px}
.gear{display:grid;gap:8px;margin:0;padding:0;list-style:none;font-size:14px}
.gear li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;gap:4px 12px}
.gear small{color:var(--muted)}
.box{display:inline-grid;place-content:center;width:16px;height:16px;border:1.5px solid currentColor;border-radius:3px;font-size:12px;line-height:1}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.rates{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.rates dt{font-size:12px;color:var(--muted)}
.rates dd{margin-top:2px;font-size:19px;font-weight:620;line-height:1.2}
.schedule{gap:6px;margin-top:18px}
.schedule li{display:flex;justify-content:space-between;gap:16px}
.schedule li span:last-child{color:var(--muted);white-space:nowrap}
.foot{margin-top:28px;font-size:12px}
@media (min-width:600px){.cues li{grid-template-columns:minmax(120px,30%) minmax(0,1fr)}.rates{gap:16px}.rates dd{font-size:22px}.node,.leg{column-gap:18px}.frame{grid-template-rows:28px 152px 14px auto auto}}
@media print{@page{size:A4;margin:14mm}:root{color-scheme:light;--text:#000;--muted:#444;--faint:#666;--line:#bbb;--page:#fff;--raised:#f1f1f1;--danger:#000;--down-steep:#3667a5;--down:#63a2cf;--flat:#84938a;--up:#b79b24;--up-steep:#b6385c}body{font-size:10pt}main{max-width:none;padding:0}.legend i,.band rect{print-color-adjust:exact;-webkit-print-color-adjust:exact}.node,.leg,.cues li,.schedule li,.gear li{break-inside:avoid}.frame{grid-template-rows:28px 100px 14px auto auto}.finish{font-size:54pt}}
`;

export function raceCardFile({
  card,
  title,
  dateText,
  downloadedOn,
  needsReview,
}: {
  card: RaceCardContent;
  title: string;
  dateText: string;
  downloadedOn: string;
  needsReview: boolean;
}) {
  const sub = card.expectedFinish
    ? `<p class="sub">${card.startTime ? `Start ${bold(card.startTime)}` : 'After the start'}${card.finishLikely ? ` · likely between ${bold(card.finishLikely.low)} and ${bold(card.finishLikely.high)}` : ''}</p>`
    : '';
  const assumption = card.assumption
    ? `<p class="assumption">${card.assumption.chips.map((chip) => `<span class="chip">${escapeHtml(chip)}</span>`).join('')}<span>${escapeHtml(card.assumption.note)}</span></p>`
    : '';
  const cues = card.cues.length
    ? section(
        'During the race',
        `<ul class="cues">${card.cues.map((cue) => `<li>${bold(cue.when)}<span>${escapeHtml(cue.text)}</span></li>`).join('')}</ul>`,
      )
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`Race card · ${title}`)}</title>
<style>${cardStyles}</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${paragraphHtml('date', dateText)}
${needsReview ? '<p class="review">This plan needed review when this copy was downloaded: the course or the target changed after it was written.</p>' : ''}
<p class="label">Expected finish</p>
${card.expectedFinish ? `<p class="finish">${escapeHtml(card.expectedFinish)}</p>` : '<p class="finish missing">Not estimated yet</p>'}
${sub}
${paragraphHtml('warning', card.warning)}
${assumption}
${card.profile ? profileHtml(card.profile) : ''}
${card.briefing ? section('Keep in mind', `<p class="long-text">${escapeHtml(card.briefing)}</p>`) : ''}
<section aria-label="Route">${routeHtml(card)}</section>
${cues}
${foodHtml(card)}
${gearHtml(card)}
${paragraphHtml('foot', `${card.writtenFor} · plan revision ${card.revision}`)}
${paragraphHtml('stamp', `Saved copy downloaded on ${downloadedOn} from plan revision ${card.revision}. It does not update: if the plan changes, download it again.`)}
</main>
</body>
</html>
`;
}
