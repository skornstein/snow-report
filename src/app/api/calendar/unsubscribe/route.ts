import { supabase } from '@/lib/supabase';
import { CAL_PAGE, escapeHtml, page, verifyCalToken } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

// GET = footer link -> confirm page (never deletes). POST = the button, or RFC 8058 one-click from the mailbox provider -> delete.

function params(request: Request) {
    const q = new URL(request.url).searchParams;
    const email = q.get('email') || '', token = q.get('token') || '';
    return email && verifyCalToken('unsubscribe', email, token) ? { email, token } : null;
}
const invalid = () => page('Invalid link', `<h1>This link isn't valid</h1><p>Use the Unsubscribe link at the bottom of your most recent Valley Calendar email.</p><a class="btn secondary" href="${CAL_PAGE}">Back to the calendar</a>`, 400);

export async function GET(request: Request) {
    const p = params(request);
    if (!p) return invalid();
    const action = `/api/calendar/unsubscribe?${new URLSearchParams(p).toString()}`;
    return page('Unsubscribe', `<h1>Unsubscribe from the Valley Calendar?</h1><p>We'll stop sending the Thursday weekend list to <strong>${escapeHtml(p.email)}</strong>.</p>
<form method="POST" action="${escapeHtml(action)}"><button type="submit" class="primary">Unsubscribe</button></form>`);
}

export async function POST(request: Request) {
    const p = params(request);
    if (!p) return invalid();
    if (!supabase) return page('Error', '<h1>Something went wrong</h1><p>Please try again in a few minutes.</p>', 500);
    const { error } = await supabase.from('calendar_subscribers').delete().eq('email', p.email);
    if (error) { console.error('[CALENDAR] unsubscribe error', error); return page('Error', '<h1>Something went wrong</h1><p>Please try again in a few minutes.</p>', 500); }
    return page('Unsubscribed', `<h1>You're unsubscribed</h1><p><strong>${escapeHtml(p.email)}</strong> won't get the Valley Calendar anymore. The calendar itself is always on the website.</p><a class="btn secondary" href="${CAL_PAGE}">Back to the calendar</a>`);
}
