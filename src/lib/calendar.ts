import { createHmac, timingSafeEqual } from 'crypto';

// Valley Calendar email list: a weekly "This Weekend in the Valley" email built from the events calendar page on
// valleyviewvt.com. Subscribers live in the Supabase table `calendar_subscribers` (status pending -> active via double opt-in).

export const SITE_URL = 'https://snow-report-delta.vercel.app';
export const CAL_PAGE = 'https://www.valleyviewvt.com/mount-snow-events-calendar/';
export const CAL_FROM = 'Valley View Villa <report@updates.valleyviewvt.com>';
export const ADDRESS = 'Valley View Villa · 158 Valley View Road, West Dover, VT 05356';
export const ALLOWED_ORIGINS = ['https://www.valleyviewvt.com', 'https://valleyviewvt.com'];
const UTM = 'utm_source=calendar-email&utm_medium=email&utm_campaign=valley_calendar';

export type CalEvent = {
    name: string; start: string; end: string; time: string; town: string; venue: string; blurb: string;
    url: string; cat: string; emoji: string; recurring: boolean;
};
export type CalData = { updated: string; hero: string; weekend: { from: string; to: string; label: string }; events: CalEvent[] };

// ---------- signed links (purpose-scoped, so a snow-report token never works here and vice versa) ----------
function secret(): string {
    const s = process.env.UNSUBSCRIBE_SECRET;
    if (!s) throw new Error('UNSUBSCRIBE_SECRET is not set');
    return s;
}
export function calToken(purpose: 'confirm' | 'unsubscribe', email: string): string {
    return createHmac('sha256', secret()).update(`valley-calendar:${purpose}:${email}`).digest('hex');
}
export function verifyCalToken(purpose: 'confirm' | 'unsubscribe', email: string, token: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(token)) return false;
    const a = Buffer.from(calToken(purpose, email), 'hex');
    const b = Buffer.from(token, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
}
export function calLink(purpose: 'confirm' | 'unsubscribe', email: string): string {
    const q = new URLSearchParams({ email, token: calToken(purpose, email) });
    return `${SITE_URL}/api/calendar/${purpose}?${q.toString()}`;
}
export function normalizeEmail(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const e = raw.trim().toLowerCase();
    return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
}

// ---------- calendar data (embedded as JSON in the calendar page by events_hub.py) ----------
export async function fetchCalendar(): Promise<CalData> {
    const res = await fetch(`${CAL_PAGE}?cb=${Date.now()}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ValleyCalendarMailer/1.0; +https://www.valleyviewvt.com/)' },
        cache: 'no-store',
    });
    if (!res.ok) throw new Error(`calendar page HTTP ${res.status}`);
    const html = await res.text();
    const m = html.match(/<script type="application\/json" id="vvc-data">([\s\S]*?)<\/script>/);
    if (!m) throw new Error('calendar data block not found on page');
    return JSON.parse(m[1]) as CalData;
}

// ---------- email ----------
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const withUtm = (u: string) => {
    const abs = u.startsWith('/') ? `https://www.valleyviewvt.com${u}` : u;
    return abs.includes('valleyviewvt.com') ? `${abs}${abs.includes('?') ? '&' : '?'}${UTM}` : abs;
};
const attr = (u: string) => esc(u);
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => day(iso).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });

function when(e: CalEvent, from: string): string {
    if (e.recurring) return e.time;
    const ongoing = e.start < from;
    const span = ongoing ? `Through ${fmt(e.end, { month: 'short', day: 'numeric' })}`
        : e.end !== e.start ? `${fmt(e.start, { weekday: 'short', month: 'short', day: 'numeric' })} – ${fmt(e.end, { month: 'short', day: 'numeric' })}`
            : fmt(e.start, { weekday: 'short', month: 'short', day: 'numeric' });
    return [span, e.time].filter(Boolean).join(', ');
}

function item(e: CalEvent, from: string): string {
    return `<tr><td style="padding:12px 0;border-top:1px solid #e5e7eb;">
        <div style="font-size:13px;color:#1a6bb5;font-weight:700;letter-spacing:.02em;">${esc(when(e, from))}</div>
        <div style="font-size:17px;font-weight:700;margin:2px 0;"><a href="${attr(withUtm(e.url))}" style="color:#1f2937;text-decoration:none;">${esc(e.emoji)} ${esc(e.name)}</a></div>
        <div style="font-size:14px;color:#4b5563;">${esc(e.blurb)}</div>
        <div style="font-size:13px;color:#6b7280;margin-top:2px;">${esc(e.venue)}, ${esc(e.town)}</div>
    </td></tr>`;
}

export function weekendSubject(d: CalData, count: number): string {
    return `This weekend in the valley: ${count} thing${count === 1 ? '' : 's'} to do, ${d.weekend.label}`;
}

export function weeklyEmail(d: CalData, unsubscribe: string): { html: string; weekendCount: number; total: number } {
    const { from, to } = d.weekend;
    const dated = d.events.filter(e => !e.recurring);
    const weekend = dated.filter(e => e.start <= to && e.end >= from);
    const nextTo = new Date(day(to).getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const next = dated.filter(e => e.start > to && e.start <= nextTo).slice(0, 6);
    const weekly = d.events.filter(e => e.recurring).slice(0, 6);
    const section = (title: string, rows: string) => rows ? `
        <h2 style="font-size:19px;margin:28px 0 4px;color:#1f2937;">${title}</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>` : '';
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(weekend.slice(0, 3).map(e => e.name).join(' · '))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
<tr><td><img src="${attr(d.hero)}" width="600" alt="The Deerfield Valley from West Dover, VT" style="display:block;width:100%;height:auto;max-height:260px;object-fit:cover;"></td></tr>
<tr><td style="padding:24px 28px 8px;">
    <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;font-weight:700;">The Valley Calendar</div>
    <h1 style="font-size:24px;line-height:1.25;margin:6px 0 4px;">This weekend in Dover &amp; Wilmington · ${esc(d.weekend.label)}</h1>
    <p style="font-size:15px;color:#4b5563;margin:0;">${weekend.length ? `${weekend.length} confirmed event${weekend.length === 1 ? '' : 's'} near Mount Snow this weekend, checked against each organizer.` : 'A quiet weekend on the calendar so far. Here’s what’s coming up next.'}</p>
    ${section('This Weekend', weekend.map(e => item(e, from)).join(''))}
    ${section('Coming Up Next Week', next.map(e => item(e, from)).join(''))}
    ${section('Every Week This Season', weekly.map(e => item(e, from)).join(''))}
    <div style="text-align:center;margin:28px 0 24px;">
        <a href="${attr(withUtm(CAL_PAGE))}" style="display:inline-block;background:#1a6bb5;color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:700;font-size:15px;">See the full calendar</a>
    </div>
    <p style="font-size:13px;color:#6b7280;margin:0 0 20px;">Plans change, especially in winter. Check the official link before you head out.</p>
</td></tr>
<tr><td style="background:#f9fafb;padding:18px 28px;text-align:center;font-size:12px;color:#9ca3af;line-height:1.6;">
    You're getting this because you signed up for the Valley Calendar on valleyviewvt.com.<br>
    ${esc(ADDRESS)}<br>
    <a href="${attr(unsubscribe)}" style="color:#9ca3af;">Unsubscribe</a>
</td></tr></table></td></tr></table></body></html>`;
    return { html, weekendCount: weekend.length, total: weekend.length + next.length };
}

export function confirmEmail(confirmUrl: string): string {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:8px;border:1px solid #e5e7eb;">
<tr><td style="padding:28px;">
    <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#6b7280;font-weight:700;">The Valley Calendar</div>
    <h1 style="font-size:22px;margin:6px 0 10px;">Confirm your subscription</h1>
    <p style="font-size:15px;color:#4b5563;margin:0 0 20px;">Tap below to get one email every Thursday morning with what's on that weekend in Dover, West Dover and Wilmington, Vermont.</p>
    <a href="${attr(confirmUrl)}" style="display:inline-block;background:#1a6bb5;color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:700;font-size:15px;">Yes, send me the weekend list</a>
    <p style="font-size:13px;color:#6b7280;margin:20px 0 0;">Didn't sign up? Ignore this email and you won't hear from us.</p>
</td></tr>
<tr><td style="background:#f9fafb;padding:14px 28px;text-align:center;font-size:12px;color:#9ca3af;">${esc(ADDRESS)}</td></tr>
</table></td></tr></table></body></html>`;
}

// ---------- small HTML pages for confirm / unsubscribe ----------
export function page(title: string, body: string, status = 200): Response {
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title} | Valley View Villa</title>
<link rel="icon" href="https://www.valleyviewvt.com/wp-content/uploads/2024/10/cropped-4-192x192.png">
<style>
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;background:#f3f4f6;margin:0;padding:72px 16px;line-height:1.5}
.card{max-width:448px;margin:0 auto;background:#fff;border-radius:8px;padding:32px;text-align:center;border:1px solid #e5e7eb}
.logo{height:48px;width:auto;margin-bottom:8px}.brand{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#6b7280;margin-bottom:22px}
h1{font-size:20px;margin:0 0 8px}p{color:#4b5563;margin:0 0 22px}
button,.btn{display:block;width:100%;box-sizing:border-box;border:0;border-radius:6px;padding:12px;font-size:16px;font-weight:700;cursor:pointer;text-decoration:none;font-family:inherit}
.primary{background:#1a6bb5;color:#fff}.secondary{background:#f3f4f6;color:#1f2937}
</style></head><body><div class="card">
<img class="logo" src="https://i0.wp.com/valleyviewvt.com/wp-content/uploads/2024/10/Valley_View_Villa_Logo_Grey_White_Circle_Transparent_Background-768x635.png" alt="Valley View Villa">
<div class="brand">Valley View Villa · Valley Calendar</div>${body}</div></body></html>`;
    return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}
export const escapeHtml = esc;
