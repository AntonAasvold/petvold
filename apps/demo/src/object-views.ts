/**
 * The pages for a policy, a claim and a customer: the events as a timeline,
 * what the checks say about the object, and beside them what Petvold's API
 * says when the page is shown. What the API gives is shown, never stored.
 */
import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { BankAccount } from './bank.ts';
import { bankAccountPart } from './bank-views.ts';
import type { CheckResult, Finding } from './checks.ts';
import { formatMoney, shortType, summary } from './cloud-event.ts';
import { claimEvents, findingsOn, noticesOfParty, partyEvents, policiesOfParty, policyEvents, policyStory, stepAmount } from './objects.ts';
import type { Animal, Claim, ClaimSummary, Got, Invoice, Party, PayerAccount, Payout, Policy, PremiumPlan } from './petvold.ts';
import type { StoredEvent } from './store.ts';
import { T } from './texts-sv.ts';
import { backofficePath, eventsHref, findingRows, formatTime, idLink, layout, type Ctx } from './views.ts';

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

const money = (m: { amount: number; currency: string } | undefined) => (m ? formatMoney(m.amount, m.currency) : '–');
const row = (label: string, v: Html | string) => html`<div class="pv-dl__row"><dt>${label}</dt><dd>${v}</dd></div>`;
const bo = (ctx: Ctx, id: string) => {
  const p = backofficePath(id);
  return p ? html` · <a href="${ctx.backofficeUrl}${p}">${T.backoffice}</a>` : '';
};

function table(head: string[], rows: Html[]): Html {
  return html`<div class="table-wrap">
    <table>
      <thead>
        <tr>
          ${head.map((h) => html`<th scope="col">${h}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>`;
}

/** Why the API part is missing, or the part. */
function fromApi<T>(g: Got<T>, show: (v: T) => Html): Html {
  if (g.ok) return show(g.value);
  return html`<p class="hint">${g.status === 404 || g.status === 403 ? T.apiNotFound : T.apiFailed(g.message)}</p>`;
}

function heading(ctx: Ctx, title: string, id: string): Html {
  return html`<h1>${title} <span class="pv-mono">${id}</span></h1>
    <p class="links"><a href="${eventsHref(ctx, { subject: id })}">${T.allEvents}</a>${bo(ctx, id)}</p>`;
}

function checksPart(ctx: Ctx, found: { check: CheckResult['id']; f: Finding }[]): Html {
  return html`<h2>${T.checksTitle}</h2>
    ${found.length ? findingRows(ctx, found) : html`<p><span class="pv-badge pv-badge--solid">${T.status.ok}</span> ${T.checksHold}</p>`}`;
}

export function timeline(ctx: Ctx, events: StoredEvent[]): Html {
  return html`<h2>${T.timelineTitle} (${events.length})</h2>
    <p class="hint">${T.timelineHow}</p>
    ${table(
      [T.colTime, T.colType, T.colSubject, T.colDetails],
      events.map(
        (s) => html`<tr class="${s.deliveries > 1 ? 'dup' : ''}">
          <td class="pv-mono nowrap"><a href="${ctx.base}events/${encodeURIComponent(s.id)}">${formatTime(s.event.time)}</a></td>
          <td class="pv-mono">${shortType(s.event.type)}</td>
          <td>${idLink(ctx, s.event.subject)}</td>
          <td>${summary(s.event.data).map((f) => html`<span class="field"><span class="key">${f.key}</span> ${f.value}</span>`)}</td>
        </tr>`,
      ),
    )}`;
}

function invoicesTable(ctx: Ctx, items: Invoice[]): Html {
  if (!items.length) return html`<p class="empty">${T.noInvoices}</p>`;
  return table(
    [T.colNumber, T.colDue, T.colTotal, T.colPaid, T.colCredited, T.colOpen, T.colStatus],
    items.map(
      (i) => html`<tr class="${i.status === 'paid' || i.status === 'credited' ? '' : 'dup'}">
        <td class="pv-mono"><a href="${eventsHref(ctx, { subject: i.id })}">${i.number}</a></td>
        <td class="pv-mono nowrap">${i.dueDate}</td>
        <td class="num">${formatMoney(i.total, i.currency)}</td>
        <td class="num">${formatMoney(i.paid, i.currency)}</td>
        <td class="num">${formatMoney(i.credited, i.currency)}</td>
        <td class="num">${formatMoney(i.open, i.currency)}</td>
        <td>${T.invoiceStatus[i.status] ?? i.status}</td>
      </tr>`,
    ),
  );
}

export interface PolicyApi {
  policy: Got<Policy>;
  animal: Got<Animal> | null;
  holder: Got<Party> | null;
  plans: Got<PremiumPlan[]>;
  invoices: Got<Invoice[]>;
  claims: Got<ClaimSummary[]>;
}

const partyName = (p: Party) => (p.anonymized ? T.anonymized : (p.name ?? [p.givenName, p.familyName].filter(Boolean).join(' ')) || p.id);

export function policyPage(ctx: Ctx, id: string, events: StoredEvent[], results: CheckResult[], api: PolicyApi | null): Html {
  const story = policyStory(events, id);
  const mine = policyEvents(events, id);
  const statuses = new Map(api?.claims.ok ? api.claims.value.map((c) => [c.id, c]) : []);
  return layout(
    ctx,
    'events',
    `${T.policyTitle} ${id}`,
    html`${heading(ctx, T.policyTitle, id)}
      <section class="pv-card">
        <div class="pv-card__body">
          <dl class="pv-dl">
            ${row(T.fieldPolicyholder, story.policyholder ? html`${idLink(ctx, story.policyholder)}${api?.holder?.ok ? ` ${partyName(api.holder.value)}` : ''}` : '–')}
            ${row(T.fieldAnimal, story.animalId ? html`<span class="pv-mono">${story.animalId}</span>${api?.animal?.ok ? ` ${api.animal.value.name}` : ''}${bo(ctx, story.animalId)}` : '–')}
            ${row(T.fieldProduct, html`<span class="pv-mono">${story.terms.at(-1)?.productVersion ?? story.productVersion ?? '–'}</span>`)}
            ${row(T.fieldStatus, story.cancelled ? html`<span class="pv-badge pv-badge--pending">${T.policyCancelled(story.cancelled.effectiveDate, story.cancelled.reason)}</span>` : html`<span class="pv-badge pv-badge--solid">${T.policyActive}</span>`)}
            ${story.cancelled?.refund ? row(T.refund, money(story.cancelled.refund)) : ''}
            ${api?.policy.ok ? row(T.fieldInception, api.policy.value.inceptionDate) : ''}
          </dl>
        </div>
      </section>
      ${checksPart(ctx, findingsOn(results, [id, ...story.claims]))}
      <h2>${T.termsTitle}</h2>
      ${table(
        [T.colTerm, T.colPeriod, T.colPremium, T.colChanges],
        story.terms.map(
          (t) => html`<tr>
            <td>${t.termNo}</td>
            <td class="pv-mono nowrap">${t.start} – ${t.end}</td>
            <td class="num">${money(t.premium)}</td>
            <td>${t.changes ? T.changes(t.changes, money(t.premium ? { amount: t.adjusted, currency: t.premium.currency } : undefined)) : T.noChanges}</td>
          </tr>`,
        ),
      )}
      <h2>${T.claimsTitle}</h2>
      ${story.claims.length
        ? table(
            [T.fieldClaimNo, T.colStatus, T.colAmount],
            story.claims.map((c) => {
              const s = statuses.get(c);
              return html`<tr>
                <td>${idLink(ctx, c)}${s ? ` ${s.claimNo}` : ''}</td>
                <td>${s ? (T.claimStatus[s.status] ?? s.status) : '–'}</td>
                <td class="num">${s?.latestDecision ? money({ amount: s.latestDecision.payout, currency: s.currency }) : '–'}</td>
              </tr>`;
            }),
          )
        : html`<p class="empty">${T.noClaims}</p>`}
      <h2>${T.moneyTitle}</h2>
      <p class="hint">${T.fromApi}</p>
      ${api
        ? html`${fromApi(api.plans, (plans) =>
            table(
              [T.colTerm, T.colPeriod, T.colInterval, T.colInstallments, T.colTotal],
              plans.map(
                (p) => html`<tr>
                  <td>${p.termNo}</td>
                  <td class="pv-mono nowrap">${p.plan.termStart} – ${p.plan.termEnd}</td>
                  <td>${T.interval[p.plan.interval] ?? p.plan.interval}</td>
                  <td>${p.plan.installments.length}</td>
                  <td class="num">${formatMoney(p.plan.total, p.plan.currency)}</td>
                </tr>`,
              ),
            ),
          )}
          ${fromApi(api.invoices, (items) => invoicesTable(ctx, items))}`
        : ''}
      ${timeline(ctx, mine)}`,
  );
}

export interface ClaimApi {
  claim: Got<Claim>;
  summary: ClaimSummary | null;
  payouts: Got<Payout[]>;
}

export function claimPage(ctx: Ctx, id: string, events: StoredEvent[], results: CheckResult[], api: ClaimApi | null): Html {
  const mine = claimEvents(events, id);
  const registered = mine.find((e) => shortType(e.event.type) === 'claim.registered');
  const d = (registered?.event.data ?? {}) as Record<string, string>;
  const claim = api?.claim.ok ? api.claim.value : null;
  const invoiced = claim ? claim.lines.reduce((s, l) => s + (l.amount ?? 0), 0) : null;
  return layout(
    ctx,
    'events',
    `${T.claimTitle} ${id}`,
    html`${heading(ctx, T.claimTitle, id)}
      <section class="pv-card">
        <div class="pv-card__body">
          <dl class="pv-dl">
            ${row(T.fieldClaimNo, claim?.claimNo ?? d.claimNo ?? '–')} ${row(T.fieldPolicy, d.policyId ? idLink(ctx, d.policyId) : '–')}
            ${row(T.fieldTreatment, d.treatmentFrom ? `${d.treatmentFrom} – ${d.treatmentTo}` : '–')} ${row(T.fieldDiagnosis, html`<span class="pv-mono">${d.diagnosisCode ?? '–'}</span>`)}
            ${row(T.fieldChannel, T.channel[d.channel ?? ''] ?? d.channel ?? '–')} ${d.clinicId ? row(T.fieldClinic, html`<span class="pv-mono">${d.clinicId}</span>`) : ''}
            ${invoiced !== null && claim ? row(T.fieldInvoiced, formatMoney(invoiced, claim.currency)) : ''}
            ${api?.summary ? row(T.fieldStatus, T.claimStatus[api.summary.status] ?? api.summary.status) : ''}
          </dl>
          ${api && !api.claim.ok ? fromApi(api.claim, () => html``) : ''}
        </div>
      </section>
      ${checksPart(ctx, findingsOn(results, [id]))}
      <h2>${T.stepsTitle}</h2>
      ${table(
        [T.colTime, T.colStep, T.colAmount, T.colDetails],
        mine.map((s) => {
          const t = shortType(s.event.type);
          return html`<tr class="${s.deliveries > 1 ? 'dup' : ''}">
            <td class="pv-mono nowrap"><a href="${ctx.base}events/${encodeURIComponent(s.id)}">${formatTime(s.event.time)}</a></td>
            <td>${T.steps[t] ?? t}</td>
            <td class="num">${money(stepAmount(s))}</td>
            <td>${summary(s.event.data).filter((f) => f.key !== 'payout' && f.key !== 'amount').map((f) => html`<span class="field"><span class="key">${f.key}</span> ${f.value}</span>`)}</td>
          </tr>`;
        }),
      )}
      <h2>${T.payoutsTitle}</h2>
      <p class="hint">${T.fromApi}</p>
      ${api
        ? fromApi(api.payouts, (items) =>
            items.length
              ? table(
                  [T.colCreated, T.colAmount, T.colRecipient, T.colStatus],
                  items.map(
                    (p) => html`<tr class="${p.status === 'paid' ? '' : 'dup'}">
                      <td class="pv-mono nowrap">${formatTime(p.createdAt)}</td>
                      <td class="num">${formatMoney(p.amount, p.currency)}</td>
                      <td>${p.clinicId ? T.toClinic(p.clinicId) : p.partyId ? idLink(ctx, p.partyId) : '–'}</td>
                      <td>${T.payoutStatus[p.status] ?? p.status}</td>
                    </tr>`,
                  ),
                )
              : html`<p class="empty">${T.noPayouts}</p>`,
          )
        : ''}`,
  );
}

export interface PartyApi {
  party: Got<Party>;
  /** The animals of the party's policies, by id, those Petvold gave. */
  animals: Map<string, Animal>;
  accounts: Got<PayerAccount[]>;
  invoices: Got<Invoice[]>;
}

export function partyPage(ctx: Ctx, id: string, events: StoredEvent[], results: CheckResult[], api: PartyApi | null, bank?: { account: BankAccount | undefined; startBalance: number }): Html {
  const policies = policiesOfParty(events, id);
  const stories = policies.map((p) => ({ id: p, story: policyStory(events, p) }));
  const claims = stories.flatMap((s) => s.story.claims);
  const notices = noticesOfParty(events, id);
  const mine = partyEvents(events, id);
  const party = api?.party.ok ? api.party.value : null;
  return layout(
    ctx,
    'events',
    `${T.partyTitle} ${id}`,
    html`${heading(ctx, T.partyTitle, id)}
      <section class="pv-card">
        <div class="pv-card__body">
          ${party
            ? html`<dl class="pv-dl">
                ${row(T.fieldName, partyName(party))} ${row(T.fieldKind, T.kind[party.kind] ?? party.kind)} ${row(T.fieldMarket, party.market)}
                ${party.email ? row(T.fieldEmail, party.email) : ''} ${party.language ? row(T.fieldLanguage, party.language) : ''}
              </dl>
              <p class="hint">${T.fromApi}</p>`
            : api
              ? fromApi(api.party, () => html``)
              : ''}
        </div>
      </section>
      ${checksPart(ctx, findingsOn(results, [id, ...policies, ...claims, ...notices.map((n) => n.id)]))}
      <h2>${T.policiesTitle}</h2>
      ${stories.length
        ? table(
            [T.fieldPolicy, T.fieldAnimal, T.fieldProduct, T.colStatus, T.claimsTitle],
            stories.map(
              ({ id: p, story }) => html`<tr>
                <td>${idLink(ctx, p)}</td>
                <td>${story.animalId ? (api?.animals.get(story.animalId)?.name ?? html`<span class="pv-mono">${story.animalId}</span>`) : '–'}</td>
                <td class="pv-mono">${story.terms.at(-1)?.productVersion ?? '–'}</td>
                <td>${story.policyholder !== id ? T.transferredAway : story.cancelled ? T.policyCancelled(story.cancelled.effectiveDate, story.cancelled.reason) : T.policyActive}</td>
                <td>${story.claims.map((c, i) => html`${i ? ', ' : ''}${idLink(ctx, c)}`)}</td>
              </tr>`,
            ),
          )
        : html`<p class="empty">${T.noPolicies}</p>`}
      <h2>${T.accountTitle}</h2>
      <p class="hint">${T.fromApi}</p>
      ${api
        ? html`${fromApi(api.accounts, (accounts) =>
            accounts.length
              ? html`<div class="pv-card">
                  <div class="pv-figures">
                    ${accounts.map(
                      (a) => html`<div class="pv-figure"><span class="pv-figure__label">${T.balanceOpen} <span class="pv-mono">${a.id}</span></span><span class="pv-figure__value">${formatMoney(a.balance.open, a.currency)}</span></div>
                        <div class="pv-figure"><span class="pv-figure__label">${T.balanceCredit}</span><span class="pv-figure__value">${formatMoney(a.balance.credit, a.currency)}</span></div>`,
                    )}
                  </div>
                </div>`
              : html`<p class="empty">${T.noAccount}</p>`,
          )}
          ${fromApi(api.invoices, (items) => invoicesTable(ctx, items))}`
        : ''}
      ${bank ? bankAccountPart(bank.account, bank.startBalance) : ''}
      <h2>${T.noticesTitle}</h2>
      ${notices.length
        ? table(
            [T.colType, T.colMade, T.colDueBy, T.colOutcome],
            notices.map(
              (n) => html`<tr class="${n.outcome === 'sent' ? '' : 'dup'}">
                <td><a class="pv-mono" href="${eventsHref(ctx, { subject: n.id })}">${n.type}</a></td>
                <td class="pv-mono nowrap">${formatTime(n.createdAt)}</td>
                <td class="pv-mono nowrap">${n.dueBy}</td>
                <td>${T.noticeOutcome[n.outcome]}${n.late ? `, ${T.late}` : ''}</td>
              </tr>`,
            ),
          )
        : html`<p class="empty">${T.noNotices}</p>`}
      <details>
        <summary>${T.timelineTitle} (${mine.length})</summary>
        ${timeline(ctx, mine)}
      </details>`,
  );
}
