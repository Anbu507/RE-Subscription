/**
 * Navigation model. Titles/descriptions live here so the sidebar, the top bar and
 * the document title can never drift apart.
 */
export const NAV_SECTIONS = [
  {
    label: 'Register',
    items: [
      {
        to: '/',
        label: 'Dashboard',
        icon: 'dashboard',
        title: 'Dashboard',
        description: 'A live picture of your gym and the members who need attention.',
        end: true,
      },
      {
        to: '/gate',
        label: 'Gate lookup',
        icon: 'gate',
        title: 'Gate lookup',
        description: 'Type a Member ID and see instantly whether the membership is valid.',
      },
      {
        to: '/members',
        label: 'Members',
        icon: 'users',
        title: 'Members',
        description: 'The member register: search, add, edit, archive and restore.',
      },
    ],
  },
  {
    label: 'Money & reports',
    items: [
      {
        to: '/renewals',
        label: 'Renewals',
        icon: 'renewals',
        title: 'Renewals',
        description: 'The expiring and expired queue, ready for one-tap renewal.',
        phase: 4,
      },
      {
        to: '/payments',
        label: 'Payments',
        icon: 'payments',
        title: 'Payments',
        description: 'Record collections, part payments and receipts.',
        phase: 4,
      },
      {
        to: '/reports',
        label: 'Reports',
        icon: 'reports',
        title: 'Reports',
        description: 'Daily collection, monthly revenue and outstanding dues.',
        phase: 5,
      },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items);

/** Longest-prefix match so /members/12 highlights "Members". */
export function pageMetaFor(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const matches = ALL_NAV_ITEMS.filter((item) => item.to === path || (item.to !== '/' && path.startsWith(`${item.to}/`)));
  const exact = matches.find((item) => item.to === path);
  return exact ?? matches.sort((a, b) => b.to.length - a.to.length)[0] ?? null;
}
