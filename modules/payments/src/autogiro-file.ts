/**
 * Bankgirot's Autogiro files in the new layout (ADR 0042, punkt 5 and 6),
 * from the public technical manual (Bg Autogiro Teknisk manual, November
 * 2021). Fixed records of 80 characters in ISO 8859-1, lines ending in CRLF.
 * Pure: the writer makes the file to Bankgirot, the readers take its reports.
 * Petvold never seals a file; the insurer's file transfer does (ADR 0042, punkt 5).
 */
import type { ISODate } from '@petvold/common';

const LINE = 80;

/** Digits, right-aligned and zero-filled. */
function num(value: string | number, len: number, field: string): string {
  const s = String(value);
  if (!/^\d*$/.test(s) || s.length > len) throw new AutogiroFileError(`${field} must be at most ${len} digits: '${s}'`);
  return s.padStart(len, '0');
}

/** Text, left-aligned and blank-filled. Only what the records allow: A–Z, digits, blank and a few signs. */
function alpha(value: string, len: number, field: string): string {
  if (value.length > len || !/^[A-Z0-9 .&\-/]*$/.test(value)) throw new AutogiroFileError(`${field} must be at most ${len} characters A–Z, 0–9: '${value}'`);
  return value.padEnd(len, ' ');
}

const blank = (n: number) => ' '.repeat(n);
const ymd = (d: ISODate) => d.replaceAll('-', '');
const isoOf = (ymd8: string): ISODate => `${ymd8.slice(0, 4)}-${ymd8.slice(4, 6)}-${ymd8.slice(6, 8)}`;

function record(parts: string[]): string {
  const r = parts.join('');
  if (r.length !== LINE) throw new AutogiroFileError(`A record must be ${LINE} characters, not ${r.length}`);
  return r;
}

export class AutogiroFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutogiroFileError';
  }
}

/**
 * The clearing number as Autogiro takes it: four digits. A Swedbank account
 * with a five-digit clearing number (8xxx-x) leaves out the fifth digit, which
 * is a check digit (Bankgirot, Bankernas kontonummeruppbyggnad).
 */
export function autogiroClearing(clearing: string): string {
  if (!/^\d{4,5}$/.test(clearing)) throw new AutogiroFileError(`A clearing number has 4 or 5 digits: '${clearing}'`);
  return clearing.slice(0, 4);
}

export interface AutogiroPayee {
  /** The insurer's customer number at Bankgirot, 6 digits. */
  customerNumber: string;
  /** The insurer's bankgiro number, up to 10 digits. */
  bankgiro: string;
}

/** What goes to Bankgirot in one file. */
export interface AutogiroOutgoing {
  writtenOn: ISODate;
  /** New mandates (TK04). */
  mandates: { payerNumber: string; clearing: string; account: string; personalNumber: string }[];
  /** Cancelled mandates (TK03). */
  mandateCancellations: { payerNumber: string }[];
  /** Draws, once each (TK82, period code 0). The amount in minor units (1/100 SEK). */
  collections: { payerNumber: string; paymentDate: ISODate; amount: number; reference: string }[];
  /** Single draws called off (TK25): the same day, amount and reference as sent. */
  collectionCancellations: { payerNumber: string; paymentDate: ISODate; amount: number; reference: string }[];
}

/** The opening record of a section to Bankgirot (TK01). */
function opening(p: AutogiroPayee, writtenOn: ISODate): string {
  return record(['01', ymd(writtenOn), 'AUTOGIRO', blank(44), num(p.customerNumber, 6, 'customerNumber'), num(p.bankgiro, 10, 'bankgiro'), blank(2)]);
}

/**
 * The file to Bankgirot: a section of mandates (TK04 and TK03), one of draws
 * (TK82) and one of cancelled draws (TK25), each only when it has records.
 * Lines end in CRLF; write it in ISO 8859-1. No closing record: files to
 * Bankgirot have none.
 */
export function autogiroFile(p: AutogiroPayee, out: AutogiroOutgoing): string {
  const bg = num(p.bankgiro, 10, 'bankgiro');
  const lines: string[] = [];
  if (out.mandates.length || out.mandateCancellations.length) {
    lines.push(opening(p, out.writtenOn));
    for (const m of out.mandates) {
      if (!/^\d{12}$/.test(m.personalNumber)) throw new AutogiroFileError('A personal number is 12 digits, YYYYMMDDNNNN');
      lines.push(record(['04', bg, num(m.payerNumber, 16, 'payerNumber'), autogiroClearing(m.clearing), num(m.account, 12, 'account'), m.personalNumber, blank(20), blank(2), blank(2)]));
    }
    for (const c of out.mandateCancellations) lines.push(record(['03', bg, num(c.payerNumber, 16, 'payerNumber'), blank(52)]));
  }
  if (out.collections.length) {
    lines.push(opening(p, out.writtenOn));
    for (const c of out.collections) {
      if (!Number.isSafeInteger(c.amount) || c.amount <= 0) throw new AutogiroFileError('A draw is a positive amount in minor units (1/100 SEK)');
      lines.push(record(['82', ymd(c.paymentDate), '0', blank(3), blank(1), num(c.payerNumber, 16, 'payerNumber'), num(c.amount, 12, 'amount'), bg, alpha(c.reference, 16, 'reference'), blank(11)]));
    }
  }
  if (out.collectionCancellations.length) {
    lines.push(opening(p, out.writtenOn));
    for (const c of out.collectionCancellations) {
      lines.push(record(['25', bg, num(c.payerNumber, 16, 'payerNumber'), ymd(c.paymentDate), num(c.amount, 12, 'amount'), '82', blank(8), alpha(c.reference, 16, 'reference'), blank(6)]));
    }
  }
  if (!lines.length) throw new AutogiroFileError('Nothing to send');
  return lines.map((l) => `${l}\r\n`).join('');
}

// Reports from Bankgirot -----------------------------------------------------

/** A mandate notification (TK73): what Bankgirot did with a mandate, and why. */
export interface MandateNotice {
  payerNumber: string;
  /** 03 cancelled by the payee, 04 new, 05 payer number changed, 10, 42, 43, 44, 46: see the manual. */
  infoCode: string;
  commentCode: string;
  actionDate: ISODate;
}

/** A draw in a payment specification (TK82) or among the rejected ones. */
export interface CollectionResult {
  payerNumber: string;
  paymentDate: ISODate;
  amount: number;
  reference: string;
  /** Payment specification: 0 done, 1 no funds, 2 no connection or not approved, 9 renewed funds check. */
  status?: '0' | '1' | '2' | '9';
  /** Rejected payments: why, e.g. 01 no mandate. */
  commentCode?: string;
}

/** A refund the payer's bank made of an earlier draw (TK77). */
export interface CollectionRefund {
  payerNumber: string;
  originalPaymentDate: ISODate;
  amount: number;
  reference: string;
  refundedOn: ISODate;
  /** 01 no mandate given, 02 mandate withdrawn, 03 amount above what was expected. */
  reasonCode: string;
}

export type AutogiroReport =
  | { kind: 'mandate-notice'; writtenOn: ISODate; bankgiro: string; notices: MandateNotice[] }
  | { kind: 'payment-specification'; writtenOn: ISODate; bankgiro: string; collections: CollectionResult[]; refunds: CollectionRefund[] }
  | { kind: 'rejected-payments'; writtenOn: ISODate; bankgiro: string; collections: CollectionResult[] };

const field = (l: string, from: number, to: number) => l.slice(from - 1, to);
const trimNum = (s: string) => s.replace(/^0+(?=\d)/, '');
const reference = (s: string) => s.trimEnd();

/**
 * Reads a report from Bankgirot in the new layout: the mandate notification
 * (AG-MEDAVI), the payment specification (BET. SPEC & STOPP TK) or the rejected
 * payments (AVVISADE BET UPPDR). One kind per file, in one or more sections.
 * Throws AutogiroFileError on anything else, and when a closing record's count
 * does not match the records read.
 */
export function readAutogiroReport(content: string): AutogiroReport {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) throw new AutogiroFileError('The file is empty');
  for (const [i, l] of lines.entries()) if (l.length !== LINE) throw new AutogiroFileError(`Line ${i + 1} has ${l.length} characters, not ${LINE}`);
  const first = lines[0]!;
  if (field(first, 1, 2) !== '01' || field(first, 3, 22).trimEnd() !== 'AUTOGIRO') throw new AutogiroFileError('Not an Autogiro report in the new layout: the first record is not TK01 AUTOGIRO');
  const content45 = field(first, 45, 64).trimEnd();
  const kind = content45 === 'AG-MEDAVI' ? 'mandate-notice' : content45 === 'BET. SPEC & STOPP TK' ? 'payment-specification' : content45 === 'AVVISADE BET UPPDR' ? 'rejected-payments' : null;
  if (!kind) throw new AutogiroFileError(`Unknown report '${content45}'`);
  const bankgiro = trimNum(field(first, 71, 80));
  const writtenOn = isoOf(field(first, 25, 32));
  const notices: MandateNotice[] = [];
  const collections: CollectionResult[] = [];
  const refunds: CollectionRefund[] = [];
  let inSection = 0;
  for (const [i, l] of lines.entries()) {
    const tk = field(l, 1, 2);
    if (tk === '01') {
      if (field(l, 45, 64).trimEnd() !== content45) throw new AutogiroFileError(`Line ${i + 1}: a file holds one kind of report`);
      inSection = 0;
      continue;
    }
    if (tk === '09') {
      // The closing record counts the section's records: TK73, or TK82 in the specification, or both kinds of rejected payments.
      const expected = kind === 'mandate-notice' ? Number(field(l, 15, 21)) : kind === 'payment-specification' ? Number(field(l, 21, 32)) : Number(field(l, 15, 20)) + Number(field(l, 33, 38));
      if (expected !== inSection) throw new AutogiroFileError(`Line ${i + 1}: the closing record counts ${expected}, the section has ${inSection}`);
      continue;
    }
    if (kind === 'mandate-notice' && tk === '73') {
      notices.push({ payerNumber: field(l, 13, 28), infoCode: field(l, 62, 63), commentCode: field(l, 64, 65), actionDate: isoOf(field(l, 66, 73)) });
      inSection++;
    } else if (kind === 'payment-specification' && tk === '82') {
      // Only draws that went through are counted in the closing record.
      const status = field(l, 80, 80) as CollectionResult['status'];
      if (!['0', '1', '2', '9'].includes(status!)) throw new AutogiroFileError(`Line ${i + 1}: unknown payment status '${status}'`);
      collections.push({ payerNumber: field(l, 16, 31), paymentDate: isoOf(field(l, 3, 10)), amount: Number(field(l, 32, 43)), reference: reference(field(l, 54, 69)), status });
      if (status === '0') inSection++;
    } else if (kind === 'payment-specification' && tk === '77') {
      refunds.push({ payerNumber: field(l, 16, 31), originalPaymentDate: isoOf(field(l, 3, 10)), amount: Number(field(l, 32, 43)), reference: reference(field(l, 54, 69)), refundedOn: isoOf(field(l, 70, 77)), reasonCode: field(l, 78, 79) });
    } else if (kind === 'rejected-payments' && (tk === '82' || tk === '32')) {
      if (tk === '82') collections.push({ payerNumber: field(l, 15, 30), paymentDate: isoOf(field(l, 3, 10)), amount: Number(field(l, 31, 42)), reference: reference(field(l, 43, 58)), commentCode: field(l, 59, 60) });
      inSection++;
    } else if (!['15', '16', '17', '32'].includes(tk)) {
      // TK15–17 are deposits and withdrawals on the insurer's account, and TK32 payouts Petvold does not make: known, not used.
      throw new AutogiroFileError(`Line ${i + 1}: unexpected record TK${tk}`);
    }
  }
  if (kind === 'mandate-notice') return { kind, writtenOn, bankgiro, notices };
  if (kind === 'payment-specification') return { kind, writtenOn, bankgiro, collections, refunds };
  return { kind, writtenOn, bankgiro, collections };
}

/**
 * A report as Bankgirot writes it, for tests and the demo's fake bank (ADR
 * 0042): the same layout readAutogiroReport reads, one section. Not for
 * production: Bankgirot writes the real ones.
 */
export function writeAutogiroReport(p: AutogiroPayee, report: AutogiroReport, writtenAt = '000000'): string {
  const head = (content: string) => record(['01', alpha('AUTOGIRO', 20, 'layout'), blank(2), ymd(report.writtenOn), writtenAt.padEnd(12, '0').slice(0, 12), alpha(content, 20, 'content'), num(p.customerNumber, 6, 'customerNumber'), num(p.bankgiro, 10, 'bankgiro')]);
  const bg = num(p.bankgiro, 10, 'bankgiro');
  const lines: string[] = [];
  if (report.kind === 'mandate-notice') {
    lines.push(head('AG-MEDAVI'));
    for (const n of report.notices) lines.push(record(['73', bg, num(n.payerNumber, 16, 'payerNumber'), num(0, 16, 'account'), num(0, 12, 'personalNumber'), blank(5), num(n.infoCode, 2, 'infoCode'), num(n.commentCode, 2, 'commentCode'), ymd(n.actionDate), blank(7)]));
    lines.push(record(['09', ymd(report.writtenOn), '9900', num(report.notices.length, 7, 'count'), blank(59)]));
  } else if (report.kind === 'payment-specification') {
    lines.push(head('BET. SPEC & STOPP TK'));
    const done = report.collections.filter((c) => c.status === '0');
    for (const c of report.collections) {
      lines.push(record(['82', ymd(c.paymentDate), '0', blank(3), blank(1), num(c.payerNumber, 16, 'payerNumber'), num(c.amount, 12, 'amount'), bg, alpha(c.reference, 16, 'reference'), blank(8), blank(2), c.status ?? '0']));
    }
    for (const r of report.refunds) {
      lines.push(record(['77', ymd(r.originalPaymentDate), '0', blank(3), blank(1), num(r.payerNumber, 16, 'payerNumber'), num(r.amount, 12, 'amount'), bg, alpha(r.reference, 16, 'reference'), ymd(r.refundedOn), num(r.reasonCode, 2, 'reasonCode'), blank(1)]));
    }
    lines.push(record(['09', ymd(report.writtenOn), '9900', num(done.length ? 1 : 0, 6, 'deposits'), num(done.length, 12, 'payments'), num(0, 6, 'withdrawals'), num(0, 12, 'payouts'), num(report.refunds.length, 6, 'refunds'), blank(24)]));
  } else {
    lines.push(head('AVVISADE BET UPPDR'));
    for (const c of report.collections) lines.push(record(['82', ymd(c.paymentDate), '0', blank(3), num(c.payerNumber, 16, 'payerNumber'), num(c.amount, 12, 'amount'), alpha(c.reference, 16, 'reference'), num(c.commentCode ?? '01', 2, 'commentCode'), blank(20)]));
    const total = report.collections.reduce((s, c) => s + c.amount, 0);
    lines.push(record(['09', ymd(report.writtenOn), '9900', num(0, 6, 'payouts'), num(0, 12, 'payoutTotal'), num(report.collections.length, 6, 'collections'), num(total, 12, 'collectionTotal'), blank(30)]));
  }
  return lines.map((l) => `${l}\r\n`).join('');
}

/**
 * Reads a file to Bankgirot as Bankgirot would (TK01, TK03, TK04, TK82,
 * TK25), for the demo's fake bank that plays Bankgirot. The clearing number
 * comes back as the four digits written. Throws AutogiroFileError on what it
 * does not know.
 */
export function readAutogiroFile(content: string): AutogiroOutgoing & { bankgiro: string } {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const out: AutogiroOutgoing & { bankgiro: string } = { writtenOn: '', bankgiro: '', mandates: [], mandateCancellations: [], collections: [], collectionCancellations: [] };
  for (const [i, l] of lines.entries()) {
    if (l.length !== LINE) throw new AutogiroFileError(`Line ${i + 1} has ${l.length} characters, not ${LINE}`);
    const tk = field(l, 1, 2);
    if (tk === '01') {
      if (field(l, 11, 18) !== 'AUTOGIRO') throw new AutogiroFileError(`Line ${i + 1}: not an Autogiro opening record`);
      out.writtenOn = isoOf(field(l, 3, 10));
      out.bankgiro = trimNum(field(l, 69, 78));
    } else if (tk === '04') out.mandates.push({ payerNumber: field(l, 13, 28), clearing: field(l, 29, 32), account: trimNum(field(l, 33, 44)), personalNumber: field(l, 45, 56) });
    else if (tk === '03') out.mandateCancellations.push({ payerNumber: field(l, 13, 28) });
    else if (tk === '82') out.collections.push({ payerNumber: field(l, 16, 31), paymentDate: isoOf(field(l, 3, 10)), amount: Number(field(l, 32, 43)), reference: reference(field(l, 54, 69)) });
    else if (tk === '25') out.collectionCancellations.push({ payerNumber: field(l, 13, 28), paymentDate: isoOf(field(l, 29, 36)), amount: Number(field(l, 37, 48)), reference: reference(field(l, 59, 74)) });
    else throw new AutogiroFileError(`Line ${i + 1}: unexpected record TK${tk}`);
  }
  if (!out.writtenOn) throw new AutogiroFileError('No opening record');
  return out;
}
