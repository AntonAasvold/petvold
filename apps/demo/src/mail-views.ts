/** The mailbox's page: the emails the demo sent for offers, as the customer would see them. */
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { formatMoney } from './cloud-event.ts';
import type { Mail } from './mail.ts';
import { T } from './texts-sv.ts';
import { formatTime, layout, type Ctx } from './views.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

/** The email in English, for a recipient whose language is not Swedish. */
const EN = {
  subject: 'Your pet insurance offer',
  greeting: (name: string) => (name ? `Hello ${name},` : 'Hello,'),
  body: (premium: string, interval: string, until: string) =>
    `Thank you for asking. Here is the offer: ${premium} per ${interval}. The price holds until ${until}. The PDF has the terms, the information before you buy and how to accept.`,
  open: 'Open the offer (PDF)',
  intervals: { year: 'year', 'half-year': 'half-year', quarter: 'quarter', month: 'month' } as Record<string, string>,
};

function email(m: Mail): Html {
  const sv = m.language === 'sv';
  const premium = m.premium ? formatMoney(m.premium.amount, m.premium.currency) : '';
  const interval = (sv ? T.intervals : EN.intervals)[m.paymentInterval ?? ''] ?? m.paymentInterval ?? '';
  return html`<article class="pv-card mail">
    <div class="pv-card__body">
      <p class="hint">${formatTime(m.at)} · <span class="pv-mono">${m.offerId}</span> · <span class="pv-mono">${m.noticeId}</span></p>
      ${m.outcome === 'failed'
        ? html`<p><span class="pv-badge pv-badge--pending fail">${T.mailFailed}</span> ${m.reason}</p>`
        : html`<p><strong>${T.mailTo}:</strong> ${m.to?.name} &lt;${m.to?.email}&gt;</p>
            <h2>${sv ? T.mailSubject : EN.subject}</h2>
            <p>${(sv ? T.mailGreeting : EN.greeting)(m.to?.name ?? '')}</p>
            <p>${(sv ? T.mailBody : EN.body)(premium, interval, m.validUntil ?? '')}</p>
            <p><a class="pv-btn pv-btn--sm" href="${m.url}" target="_blank" rel="noopener noreferrer">${sv ? T.mailOpen : EN.open}</a></p>
            <p class="hint">${T.mailLinkUntil(m.linkUntil ? formatTime(m.linkUntil) : '')}</p>`}
    </div>
  </article>`;
}

export function mailPage(ctx: Ctx, x: { mails: Mail[]; waiting: number; api: boolean; error?: string | undefined }): Html {
  return layout(
    ctx,
    'mail',
    T.mailTitle,
    html`<h1>${T.mailTitle}</h1>
      <p>${T.mailHow}</p>
      ${x.error ? html`<p class="pv-card notice"><span class="pv-badge pv-badge--pending fail">${T.status.fail}</span> ${x.error}</p>` : ''}
      ${!x.api
        ? html`<p class="hint">${T.mailNoApi}</p>`
        : html`<form class="pay" method="post" action="${ctx.base}mail/send">
            ${x.waiting ? html`<span class="label">${T.mailWaiting(x.waiting)}</span>` : ''}
            <button class="pv-btn pv-btn--secondary pv-btn--sm" type="submit">${T.mailSend}</button>
          </form>`}
      ${x.mails.length ? x.mails.map(email) : html`<p class="hint">${T.mailNone}</p>`}`,
  );
}
