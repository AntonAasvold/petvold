/** What the caller may do, from GET /v1/me. The API decides every call; this only hides what would be refused. */
export interface Me {
  subject: string;
  roles: string[];
  permissions: string[];
  scope: { markets: '*' | string[]; clinicId?: string; policyIds?: string[] };
}

/** A section of the back office, shown when the caller has one of its permissions. */
export interface Section {
  /** The heading it falls under; none for the first and the last. */
  group?: Group;
  path: string;
  /** Message id of the label. */
  label: string;
  /** A Font Awesome icon in icons.json. */
  icon: string;
  /** The permissions that show it. Empty: everyone signed in. */
  anyOf: string[];
  /** The queue whose waiting items the menu counts, as a list call with its filter. */
  count?: { path: CountPath; query: Record<string, string | boolean> };
}

export type CountPath = '/v1/claims' | '/v1/applications' | '/v1/policy-proposals' | '/v1/notices' | '/v1/webhook-deliveries' | '/v1/relay-dead-letters' | '/v1/erasure-requests' | '/v1/received-payments';

/** How many wait, from one page of a list: the number, or "100+" when there are more pages. */
export function countLabel(page: { items: unknown[]; nextCursor?: string }): string {
  return page.nextCursor ? `${page.items.length}+` : String(page.items.length);
}

/** A heading in the menu over the sections that follow it. */
export type Group = 'work' | 'queues' | 'finance' | 'product' | 'operations';

/** The menu, in groups, the most used first. Each role sees its own part of it, in this order. */
export const SECTIONS: Section[] = [
  // What waits for the caller, from every queue they may see.
  { path: '/', label: 'nav.overview', icon: 'house', anyOf: [] },
  // The daily work: claims and finding the customer, the policy and the animal.
  { group: 'work', path: '/claims', label: 'nav.claims', icon: 'file-invoice', anyOf: ['claims:read'], count: { path: '/v1/claims', query: { status: 'awaiting-decision' } } },
  { group: 'work', path: '/policies', label: 'nav.policies', icon: 'paw', anyOf: ['policies:read'] },
  { group: 'work', path: '/offers', label: 'nav.offers', icon: 'file-signature', anyOf: ['offers:read'] },
  { group: 'work', path: '/parties', label: 'nav.parties', icon: 'address-book', anyOf: ['parties:read'] },
  { group: 'work', path: '/animals', label: 'nav.animals', icon: 'dog', anyOf: ['animals:read'] },
  // Queues that wait for a person.
  { group: 'queues', path: '/applications', label: 'nav.applications', icon: 'list-check', anyOf: ['policies:read'], count: { path: '/v1/applications', query: { status: 'referred' } } },
  { group: 'queues', path: '/proposals', label: 'nav.proposals', icon: 'user-check', anyOf: ['policies:read'], count: { path: '/v1/policy-proposals', query: { status: 'pending' } } },
  { group: 'queues', path: '/notices', label: 'nav.notices', icon: 'envelope', anyOf: ['notices:read'], count: { path: '/v1/notices', query: { attention: true } } },
  { group: 'queues', path: '/erasures', label: 'nav.erasures', icon: 'user-slash', anyOf: ['parties:privacy'], count: { path: '/v1/erasure-requests', query: { status: 'pending' } } },
  // Payments in and out, and the books.
  { group: 'finance', path: '/money', label: 'nav.money', icon: 'coins', anyOf: ['billing:read', 'payments:read'], count: { path: '/v1/received-payments', query: { status: 'unmatched' } } },
  { group: 'finance', path: '/accounting', label: 'nav.accounting', icon: 'calculator', anyOf: ['accounting:read'] },
  // What is sold and by which rules.
  { group: 'product', path: '/products', label: 'nav.products', icon: 'box', anyOf: ['catalog:read'] },
  { group: 'product', path: '/rule-sets', label: 'nav.ruleSets', icon: 'scale-balanced', anyOf: ['rules:read'] },
  { group: 'product', path: '/reference-data', label: 'nav.reference', icon: 'tags', anyOf: ['catalog:read'] },
  // Integration and operations.
  { group: 'operations', path: '/jobs', label: 'nav.jobs', icon: 'clock', anyOf: ['jobs:read'], count: { path: '/v1/relay-dead-letters', query: {} } },
  { group: 'operations', path: '/imports', label: 'nav.imports', icon: 'file-import', anyOf: ['imports:read'] },
  { group: 'operations', path: '/webhooks', label: 'nav.webhooks', icon: 'plug', anyOf: ['webhooks:read'], count: { path: '/v1/webhook-deliveries', query: { status: 'dead' } } },
  { group: 'operations', path: '/settings', label: 'nav.settings', icon: 'gear', anyOf: ['access:read', 'parties:privacy', 'notices:read'] },
  { path: '/docs', label: 'nav.docs', icon: 'book', anyOf: [] },
];

export const can = (me: Me | null, permission: string): boolean => !!me?.permissions.includes(permission);

/** The sections the caller sees, in order. */
export const sectionsFor = (me: Me | null): Section[] => SECTIONS.filter((s) => (s.anyOf.length === 0 ? !!me : s.anyOf.some((p) => can(me, p))));

/** The visible sections with the heading to show before each: a group's first section gets it, and a section after a group with none gets a rule. */
export function menuOf(sections: Section[]): { section: Section; heading?: Group; rule?: boolean }[] {
  return sections.map((section, i) => {
    const before = sections[i - 1]?.group;
    if (section.group && section.group !== before) return { section, heading: section.group };
    if (!section.group && before) return { section, rule: true };
    return { section };
  });
}
