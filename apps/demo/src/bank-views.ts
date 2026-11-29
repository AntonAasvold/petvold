/** The fake bank's page: invoices a customer can pay, the accounts, and what the bank sent. */
import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import { BANK_JOBS, BANK_KINDS, settled, type AutoMode, type BankAccount } from './bank.ts';
import { formatMoney } from './cloud-event.ts';
import type { Got, Invoice } from './petvold.ts';
import type { BankPayment } from './store.ts';
import { T } from './texts-sv.ts';
import { formatTime, idLink, layout, type Ctx } from './views.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const SHOWN = 100;

function payButtons(ctx: Ctx, invoiceId: string): Html {
  return html`<form class="pay" method="post" action="${ctx.base}bank/pay">
    <input type="hidden" name="invoiceId" value="${invoiceId}" />
    ${BANK_KINDS.map((k) => html`<button class="pv-btn ${k === 'pay' ? '' : 'pv-btn--secondary'} pv-btn--sm" type="submit" name="kind" value="${k}" title="${T.kindsHow[k]}">${T.kinds[k]}</button>`)}
  </form>`;
}

export function accountRows(ctx: Ctx, accounts: BankAccount[]): Html {
  return html`${accounts.map(
    (a) => html`<tr>
      <td>${a.kind === 'insurer' ? T.insurer : a.kind === 'clinic' ? html`${T.clinic} <span class="pv-mono">${a.owner}</span>` : idLink(ctx, a.owner)}</td>
      <td class="num">${formatMoney(a.paid, a.currency)}</td>
      <td class="num">${formatMoney(a.received, a.currency)}</td>
      <td class="num">${formatMoney(a.balance, a.currency)}</td>
    </tr>`,
  )}`;
}

export interface BankExtra {
  error?: string | undefined;
  ran?: { job: string; status: string; summary: string } | undefined;
  auto: AutoMode;
  /** Whether the page may start Petvold's runs. */
  jobs: boolean;
}

function controls(ctx: Ctx, x: BankExtra): Html {
  return html`<section class="pv-card">
    <div class="pv-card__body controls">
      ${x.jobs
        ? html`<form class="pay" method="post" action="${ctx.base}bank/jobs">
            <input type="hidden" name="market" value="SE" />
            <span class="label">${T.runInPetvold}</span>
            ${BANK_JOBS.map((j) => html`<button class="pv-btn pv-btn--secondary pv-btn--sm" type="submit" name="job" value="${j}" title="${j}">${T.jobs[j]}</button>`)}
          </form>`
        : ''}
      <form class="pay" method="post" action="${ctx.base}bank/auto">
        <label class="check"><input type="checkbox" name="enabled" ${x.auto.enabled ? raw('checked') : ''} /> ${T.autoMode}</label>
        <label class="pv-field inline">${T.autoSkip}<input class="pv-input" type="number" name="skipPercent" min="0" max="100" value="${x.auto.skipPercent}" /></label>
        <button class="pv-btn pv-btn--secondary pv-btn--sm" type="submit">${T.save}</button>
      </form>
      <p class="hint">${T.autoHow}</p>
    </div>
  </section>`;
}

export function bankPage(ctx: Ctx, invoices: Got<Invoice[]> | null, accounts: BankAccount[], sent: BankPayment[], x: BankExtra = { auto: { enabled: false, skipPercent: 0 }, jobs: false }): Html {
  const error = x.error;
  const shownAccounts = accounts.filter((a) => a.kind !== 'customer' || a.movements.length);
  return layout(
    ctx,
    'bank',
    T.bankTitle,
    html`<h1>${T.bankTitle}</h1>
      <p>${T.bankHow}</p>
      ${error ? html`<p class="pv-card notice"><span class="pv-badge pv-badge--pending fail">${T.status.fail}</span> ${error}</p>` : ''}
      ${x.ran ? html`<p class="pv-card notice ${x.ran.status === 'succeeded' ? 'done' : ''}"><span class="pv-badge ${x.ran.status === 'succeeded' ? 'pv-badge--solid' : 'pv-badge--pending fail'}">${T.jobStatus[x.ran.status] ?? x.ran.status}</span> ${T.jobs[x.ran.job] ?? x.ran.job}${x.ran.summary ? `: ${x.ran.summary}` : ''}</p>` : ''}
      ${controls(ctx, x)}
      <h2>${T.toPay}</h2>
      <p class="hint">${T.toPayHow}</p>
      ${!invoices
        ? html`<p class="hint">${T.bankNoApi}</p>`
        : !invoices.ok
          ? html`<p class="hint">${T.apiFailed(invoices.message)}</p>`
          : invoices.value.length
            ? html`<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">${T.colNumber}</th>
                      <th scope="col">${T.colCustomer}</th>
                      <th scope="col">${T.colDue}</th>
                      <th scope="col">${T.colOpen}</th>
                      <th scope="col">${T.colStatus}</th>
                      <th scope="col">${T.colActions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${[...invoices.value]
                      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number))
                      .slice(0, SHOWN)
                      .map(
                        (i) => html`<tr>
                          <td class="pv-mono nowrap">${i.number}</td>
                          <td>${idLink(ctx, i.partyId)}</td>
                          <td class="pv-mono nowrap">${i.dueDate}</td>
                          <td class="num">${formatMoney(i.open, i.currency)}</td>
                          <td>${T.invoiceStatus[i.status] ?? i.status}</td>
                          <td>${payButtons(ctx, i.id)}</td>
                        </tr>`,
                      )}
                  </tbody>
                </table>
              </div>`
            : html`<p class="empty">${T.noToPay}</p>`}
      <h2>${T.accountsTitle}</h2>
      <p class="hint">${T.accountsHow}</p>
      ${shownAccounts.length
        ? html`<div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">${T.colOwner}</th>
                  <th scope="col">${T.colOut}</th>
                  <th scope="col">${T.colIn}</th>
                  <th scope="col">${T.colBalance}</th>
                </tr>
              </thead>
              <tbody>
                ${accountRows(ctx, shownAccounts)}
              </tbody>
            </table>
          </div>`
        : html`<p class="empty">${T.noAccounts}</p>`}
      <h2>${T.sentTitle}</h2>
      ${sent.length
        ? html`<div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">${T.colTime}</th>
                  <th scope="col">${T.colCustomer}</th>
                  <th scope="col">${T.colActions}</th>
                  <th scope="col">${T.colAmount}</th>
                  <th scope="col">${T.colBankId}</th>
                  <th scope="col">${T.colAnswer}</th>
                </tr>
              </thead>
              <tbody>
                ${[...sent].reverse().slice(0, SHOWN).map(
                  (p) => html`<tr class="${settled(p) ? '' : 'dup'}">
                    <td class="pv-mono nowrap">${formatTime(p.sentAt)}</td>
                    <td>${idLink(ctx, p.partyId)}</td>
                    <td>${T.kinds[p.kind]}</td>
                    <td class="num">${formatMoney(p.amount, p.currency)}</td>
                    <td class="pv-mono">${p.id}</td>
                    <td>${p.answer ?? T.noAnswer}</td>
                  </tr>`,
                )}
              </tbody>
            </table>
          </div>`
        : html`<p class="empty">${T.noSent}</p>`}`,
  );
}

/** The customer's account in the bank, for the customer's page. */
export function bankAccountPart(account: BankAccount | undefined, startBalance: number, currency = 'SEK'): Html {
  const a = account;
  return html`<h2>${T.bankAccount}</h2>
    <div class="pv-card">
      <div class="pv-figures">
        <div class="pv-figure"><span class="pv-figure__label">${T.colBalance}</span><span class="pv-figure__value">${formatMoney(a?.balance ?? startBalance, a?.currency ?? currency)}</span></div>
        <div class="pv-figure"><span class="pv-figure__label">${T.colOut}</span><span class="pv-figure__value">${formatMoney(a?.paid ?? 0, a?.currency ?? currency)}</span></div>
        <div class="pv-figure"><span class="pv-figure__label">${T.colIn}</span><span class="pv-figure__value">${formatMoney(a?.received ?? 0, a?.currency ?? currency)}</span></div>
      </div>
    </div>
    ${a?.movements.length
      ? html`<div class="table-wrap">
          <table>
            <tbody>
              ${a.movements.map((m) => html`<tr><td class="pv-mono nowrap">${formatTime(m.at)}</td><td>${T.movement[m.text]}</td><td class="pv-mono">${m.ref}</td><td class="num">${formatMoney(m.amount, m.currency)}</td></tr>`)}
            </tbody>
          </table>
        </div>`
      : ''}`;
}
