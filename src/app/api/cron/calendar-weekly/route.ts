import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { sendEmail } from '@/lib/email';
import { CAL_FROM, calLink, fetchCalendar, weekendSubject, weeklyEmail } from '@/lib/calendar';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Thursday-morning "This Weekend in the Valley" send (vercel.json cron). Auth: Bearer CRON_SECRET.
// ?preview=1 returns the email HTML without sending. ?link=confirm|unsubscribe&for=<email> returns a signed link. ?to=<address> sends one copy to that address only (testing).
// Skips anyone already sent to in the last 5 days, so a retried cron never double-sends.

export async function GET(request: Request) {
    if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
        return new NextResponse('Unauthorized', { status: 401 });
    }
    const q = new URL(request.url).searchParams;
    // Admin helper (same auth): ?link=confirm|unsubscribe&for=<email> returns that subscriber's signed link, for support and testing.
    const linkFor = q.get('for'), linkKind = q.get('link');
    if (linkFor) {
        if (linkKind !== 'confirm' && linkKind !== 'unsubscribe') return NextResponse.json({ error: 'link must be confirm or unsubscribe' }, { status: 400 });
        return NextResponse.json({ url: calLink(linkKind, linkFor) });
    }
    try {
        const data = await fetchCalendar();
        if (q.get('preview')) {
            const { html } = weeklyEmail(data, calLink('unsubscribe', 'preview@example.com'));
            return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
        if (data.weekend.to < today) {
            console.error(`[CALENDAR] calendar page is stale (weekend ${data.weekend.to} < ${today}); not sending`);
            return NextResponse.json({ success: false, message: 'Calendar page is stale; skipped.' }, { status: 409 });
        }
        const sample = weeklyEmail(data, '');
        if (sample.total === 0) return NextResponse.json({ success: true, message: 'No events this weekend or next week; skipped.' });
        const subject = weekendSubject(data, sample.weekendCount);

        const only = q.get('to');
        if (only) {
            const r = await sendEmail({ to: only, from: CAL_FROM, subject, html: weeklyEmail(data, calLink('unsubscribe', only)).html, unsubscribe: calLink('unsubscribe', only) });
            return NextResponse.json({ success: r.success, to: only, subject });
        }
        if (!supabase) return NextResponse.json({ success: false, message: 'Supabase not configured' }, { status: 500 });

        const cutoff = new Date(Date.now() - 5 * 86400000).toISOString();
        const { data: subs, error } = await supabase.from('calendar_subscribers')
            .select('email, last_sent_at').eq('status', 'active');
        if (error) throw error;
        let sent = 0, failed = 0, skipped = 0;
        for (const s of subs || []) {
            if (s.last_sent_at && s.last_sent_at > cutoff) { skipped++; continue; }
            const unsub = calLink('unsubscribe', s.email);
            const r = await sendEmail({ to: s.email, from: CAL_FROM, subject, html: weeklyEmail(data, unsub).html, unsubscribe: unsub });
            if (r.success) {
                sent++;
                await supabase.from('calendar_subscribers').update({ last_sent_at: new Date().toISOString() }).eq('email', s.email);
            } else failed++;
            await new Promise(res => setTimeout(res, 600)); // stay under Resend's 2 requests/second
        }
        console.log(`[CALENDAR] weekly send: ${sent} sent, ${failed} failed, ${skipped} skipped`);
        return NextResponse.json({ success: true, subject, stats: { active: subs?.length || 0, sent, failed, skipped } });
    } catch (e: unknown) {
        console.error('[CALENDAR] weekly send error', e);
        return NextResponse.json({ success: false, error: String(e) }, { status: 500 });
    }
}
