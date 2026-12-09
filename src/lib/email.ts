import { Resend } from 'resend';
import { unsubscribeUrl } from './unsubscribe';

const resendKey = process.env.RESEND_API_KEY!;

export const resend = resendKey ? new Resend(resendKey) : null;

const SNOW_FROM = 'Snow Report <report@updates.valleyviewvt.com>'; // Must match verified subdomain

// `from` and `unsubscribe` let other lists (e.g. the Valley Calendar) reuse this sender with their own name and unsubscribe link.
export async function sendEmail({ to, subject, html, from = SNOW_FROM, unsubscribe }:
    { to: string, subject: string, html: string, from?: string, unsubscribe?: string }) {
    const listUnsub = unsubscribe ?? unsubscribeUrl(to);
    if (!resend) {
        console.log(`[MOCK EMAIL] To: ${to} | Subject: ${subject}`);
        return { success: true, id: 'mock-id' };
    }

    try {
        const { data, error } = await resend.emails.send({
            from,
            to,
            subject,
            html,
            // RFC 8058 one-click unsubscribe (Gmail/Yahoo bulk-sender requirement); provider POSTs to this URL.
            headers: {
                'List-Unsubscribe': `<${listUnsub}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
        });

        if (error) {
            console.error('Resend API Returned Error:', error);
            return { success: false, error };
        }

        return { success: true, id: data?.id };
    } catch (error) {
        console.error('Resend Network/SDK Error:', error);
        return { success: false, error };
    }
}
