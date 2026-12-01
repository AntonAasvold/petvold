/**
 * Draws by Autogiro (ADR 0042, punkt 4 and 5): billing orders one per invoice
 * of a payer account with autogiro, and payments sends it to Bankgirot in the
 * next file. Bankgirot's answer (step 7f) makes it paid or failed. Pure parts.
 */
import type { ISODate, Timestamp } from '@petvold/common';

export interface Collection {
  id: string;
  invoiceId: string;
  payerAccountId: string;
  partyId: string;
  market: string;
  currency: string;
  /** Minor units. */
  amount: number;
  dueDate: ISODate;
  /** The due date, or the next bank day (ADR 0042, punkt 4). */
  paymentDate: ISODate;
  /** The invoice's OCR, the draw's reference at Bankgirot. */
  reference: string;
  /** The mandate and payer number it is drawn with; none when there was no active mandate. */
  mandateId?: string;
  payerNumber?: string;
  /** The event from billing that ordered it. */
  sourceEventId: string;
  createdAt: Timestamp;
  /** Called off, e.g. the invoice was paid or credited first. Sent as TK25 if the draw was sent. */
  cancellation?: { at: Timestamp; reason: string };
  /** Bankgirot's answer (step 7f), or that it could not be ordered. */
  result?: { status: 'paid' | 'failed' | 'retrying'; code?: string; at: Timestamp; paymentId?: string };
}

export type CollectionStatus = 'ordered' | 'sent' | 'cancelled' | 'paid' | 'failed' | 'retrying';

/** A file to Bankgirot (ADR 0042, punkt 5). Never changes, but its content goes when a payer in it is erased. */
export interface AutogiroFile {
  id: string;
  /** What it carried: new mandates, cancelled mandates, draws, cancelled draws. */
  mandateIds: string[];
  mandateCancellationIds: string[];
  collectionIds: string[];
  collectionCancellationIds: string[];
  /** The parties in it, so the content can be erased with any of them. */
  partyIds: string[];
  sha256: string;
  createdBy: string;
  createdAt: Timestamp;
  /** ISO 8859-1 text with CRLF. It holds personal and account numbers: null once a party in it is erased. */
  content: string | null;
}

/** Where a draw stands, from what it is and which files carried it. */
export function collectionStatus(c: Collection, sent: ReadonlySet<string>): CollectionStatus {
  if (c.cancellation) return 'cancelled';
  if (c.result) return c.result.status;
  return sent.has(c.id) ? 'sent' : 'ordered';
}

/** A report from Bankgirot read in (ADR 0042, punkt 6). Never changes. */
export interface AutogiroReportRecord {
  id: string;
  kind: 'mandate-notice' | 'payment-specification' | 'rejected-payments';
  writtenOn: string;
  /** SHA-256 of the file as uploaded. The same report is read once. */
  sha256: string;
  importedBy: string;
  importedAt: Timestamp;
  outcome: {
    /** Mandates Bankgirot approved, rejected or cancelled, and notices of mandates Petvold does not know. */
    mandates: { activated: number; rejected: number; cancelled: number; unknown: number };
    /** Draws paid, failed or checked again, and those Petvold does not know. */
    collections: { paid: number; failed: number; retrying: number; unknown: number };
    /** The payments the paid draws became. */
    paymentIds: string[];
    /** Refunds of earlier draws (TK77): the payment each reversed, when Petvold has it. */
    refunds: { payerNumber: string; originalPaymentDate: string; amount: number; reference: string; refundedOn: string; reasonCode: string; paymentId?: string }[];
  };
}

/** A payment the payer's bank took back (TK77, ADR 0042, punkt 6). Once per payment; the payment never changes. */
export interface PaymentReversal {
  paymentId: string;
  amount: number;
  /** Bankgirot's refund code: 01 no mandate, 02 mandate withdrawn, 03 amount above what was expected. */
  reasonCode: string;
  reversedOn: string;
  at: Timestamp;
}
