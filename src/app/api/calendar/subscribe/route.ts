import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { sendEmail } from '@/lib/email';
import { ALLOWED_ORIGINS, CAL_FROM, calLink, confirmEmail, normalizeEmail } from '@/lib/calendar';

export const dynamic = 'force-dynamic';

// POST {email, website?, source?} from the signup box on valleyviewvt.com.
// Double opt-in: writes a `pending` row and emails a confirm link; nothing is sent weekly until it's confirmed.
// `website` is a honeypot field (hidden from people); bots that fill it get a silent success.

function cors(origin: string | null): Record<string, string> {
    const o = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
    return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
}

export async function OPTIONS(request: Request) {
    return new Response(null, { status: 204, headers: cors(request.headers.get('origin')) });
}

export async function POST(request: Request) {
    const headers = cors(request.headers.get('origin'));
    const ok = (message: string) => NextResponse.json({ success: true, message }, { headers });
    try {
        const body = await request.json().catch(() => ({}));
        if (body.website) return ok('Check your inbox to confirm.');
        const email = normalizeEmail(body.email);
        if (!email) return NextResponse.json({ success: false, message: 'Please enter a valid email address.' }, { status: 400, headers });
        const source = typeof body.source === 'string' ? body.source.slice(0, 80) : 'calendar-page';
        if (!supabase) return NextResponse.json({ success: false, message: 'Signup is not available right now.' }, { status: 503, headers });

        const { data: existing, error: readErr } = await supabase
            .from('calendar_subscribers').select('status, created_at').eq('email', email).maybeSingle();
        if (readErr) throw readErr;
        if (existing?.status === 'active') return ok("You're already on the list. The next email goes out Thursday.");
        // Don't resend a confirmation more than once every 10 minutes for the same address.
        if (existing && Date.now() - new Date(existing.created_at).getTime() < 10 * 60 * 1000) return ok('Check your inbox to confirm.');

        const { error } = await supabase.from('calendar_subscribers')
            .upsert({ email, status: 'pending', source, created_at: new Date().toISOString() }, { onConflict: 'email' });
        if (error) throw error;

        const sent = await sendEmail({
            to: email, from: CAL_FROM, subject: 'Confirm: the weekend list for Dover & Wilmington, VT',
            html: confirmEmail(calLink('confirm', email)), unsubscribe: calLink('unsubscribe', email),
        });
        if (!sent.success) console.error('[CALENDAR] confirmation send failed');
        return ok('Check your inbox to confirm.');
    } catch (e) {
        console.error('[CALENDAR] subscribe error', e);
        return NextResponse.json({ success: false, message: 'Something went wrong. Please try again.' }, { status: 500, headers });
    }
}
