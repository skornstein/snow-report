import { supabase } from '@/lib/supabase';
import { CAL_PAGE, escapeHtml, page, verifyCalToken } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

// GET = link in the confirmation email -> a page with a button (link scanners prefetch GETs, so GET never confirms).
// POST = the button -> status active.

function params(request: Request) {
    const q = new URL(request.url).searchParams;
    const email = q.get('email') || '', token = q.get('token') || '';
    return email && verifyCalToken('confirm', email, token) ? { email, token } : null;
}
const invalid = () => page('Invalid link', `<h1>This link isn't valid</h1><p>It may be incomplete. Sign up again from the events calendar and use the newest confirmation email.</p><a class="btn secondary" href="${CAL_PAGE}">Back to the calendar</a>`, 400);

export async function GET(request: Request) {
    const p = params(request);
    if (!p) return invalid();
    const action = `/api/calendar/confirm?${new URLSearchParams(p).toString()}`;
    return page('Confirm', `<h1>Get the weekend list?</h1><p>One email every Thursday morning to <strong>${escapeHtml(p.email)}</strong> with what's on that weekend in Dover, West Dover and Wilmington.</p>
<form method="POST" action="${escapeHtml(action)}"><button type="submit" class="primary">Confirm my subscription</button></form>`);
}

export async function POST(request: Request) {
    const p = params(request);
    if (!p) return invalid();
    if (!supabase) return page('Error', '<h1>Something went wrong</h1><p>Please try again in a few minutes.</p>', 500);
    const { data, error } = await supabase.from('calendar_subscribers')
        .update({ status: 'active', confirmed_at: new Date().toISOString() }).eq('email', p.email).select('email');
    if (error) { console.error('[CALENDAR] confirm error', error); return page('Error', '<h1>Something went wrong</h1><p>Please try again in a few minutes.</p>', 500); }
    if (!data?.length) return page('Not found', `<h1>We couldn't find that signup</h1><p>Please sign up again from the events calendar.</p><a class="btn secondary" href="${CAL_PAGE}">Back to the calendar</a>`, 404);
    return page("You're in", `<h1>You're on the list</h1><p>The first weekend list arrives Thursday morning. Until then, here's everything on the calendar.</p><a class="btn primary" href="${CAL_PAGE}?utm_source=calendar-email&utm_medium=email&utm_campaign=valley_calendar_confirm">See what's on</a>`);
}
