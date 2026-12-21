import {
    LayoutDashboard,
    ClipboardList,
    NotebookPen,
    Ruler,
    BookMarked,
    Dumbbell,
    FolderKanban,
    Ban,
    GraduationCap,
    StickyNote,
    Timer,
    CircleUserRound,
    Network,
    Salad,
    HeartPulse,
    Wallet,
    Clapperboard,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface NavItem {
    to: string;
    label: string;
    icon: LucideIcon;
    /** Off-site destinations open in a new tab instead of navigating. */
    external?: boolean;
    href?: string;
    /**
     * Other pages in the same group. The rail shows only the group's primary
     * icon; hovering it lists these with their text labels. Keeping the list
     * here rather than in the rail is what lets the mobile sheet and the page
     * titles read the same model.
     */
    children?: NavItem[];
}

// Single source of truth for every navigation surface: the desktop sidebar,
// the tablet bottom bar, and the mobile "More" sheet all read from here so the
// three can't drift apart.
//
// The rail used to be one icon per page -- eighteen of them, all the same size,
// which made the important ones impossible to find. Grouping cuts it to eight
// and gives each group a primary page: clicking the group opens that page, and
// hovering lists the rest.
export const navGroups: NavItem[] = [
    { to: '/Dashboard', label: 'Dashboard', icon: LayoutDashboard },
    {
        to: '/Daily-Log',
        label: 'Daily',
        icon: ClipboardList,
        children: [
            { to: '/Journal', label: 'Journal', icon: NotebookPen },
            { to: '/Nutrition', label: 'Nutrition', icon: Salad },
            { to: '/Mind-Charts', label: 'Mind Charts', icon: Network },
        ],
    },
    {
        to: '/Measurements',
        label: 'Body',
        icon: Ruler,
        children: [
            { to: '/Health', label: 'Health', icon: HeartPulse },
            { to: '/Workouts', label: 'Workouts', icon: Dumbbell },
        ],
    },
    {
        to: '/Academic',
        label: 'Learning',
        icon: GraduationCap,
        children: [
            { to: '/Reading', label: 'Book Notes', icon: BookMarked },
            { to: '/Notes', label: 'Notes', icon: StickyNote },
        ],
    },
    {
        to: '/Projects',
        label: 'Life',
        icon: FolderKanban,
        children: [
            { to: '/Money', label: 'Money', icon: Wallet },
            { to: '/Abstinence', label: 'Abstinence', icon: Ban },
            // The clock -- countdown, stopwatch, intervals, alarms, world clock.
            // `/Study-Timer` still redirects here, so old bookmarks land on it.
            { to: '/Timer', label: 'Timer', icon: Timer },
        ],
    },
    { to: '/Books', label: 'Books', icon: BookMarked },
    {
        to: 'https://track1st.vercel.app',
        label: 'Track1st',
        icon: Clapperboard,
        external: true,
        href: 'https://track1st.vercel.app',
    },
    { to: '/Profile', label: 'Profile', icon: CircleUserRound },
];

/** Every destination, group primaries first and then their children. */
export const navItems: NavItem[] = navGroups.flatMap(group =>
    group.children ? [group, ...group.children] : [group],
);

// Sub-routes keep their section highlighted: a workout template's week at
// /Workouts?template=X counts as Workouts, /Daily-Log/History as Daily Log, and
// so on.
export const isNavItemActive = (pathname: string, to: string): boolean => {
    if (to.startsWith('http')) return false;
    const path = pathname.toLowerCase().replace(/\/+$/, '');
    const target = to.toLowerCase();
    return path === target || path.startsWith(target + '/');
};

/** A group is active when its primary or any of its children is the open page. */
export const isNavGroupActive = (pathname: string, group: NavItem): boolean =>
    isNavItemActive(pathname, group.to)
    || (group.children ?? []).some(child => isNavItemActive(pathname, child.to));

// Every route gets its own navbar title because the pages no longer render a
// visible heading. Exact paths are matched first, then a parent segment
// (dynamic routes such as /Daily-Log/Edit/:id fall back to /Daily-Log).
const PAGE_TITLES: Record<string, string> = {
    '/credits': 'Credits',
    '/privacy-policy': 'Privacy Policy',
    '/terms-of-service': 'Terms of Service',
    '/Dashboard': 'Dashboard',
    '/Daily-Log/Setup': 'Daily Log Setup',
    '/Daily-Log': 'Daily Log',
    '/Daily-Log/History': 'Daily Log History',
    '/Journal': 'Journal',
    '/Journal/Edit': 'Edit Entry',
    '/Mind-Charts': 'Mind Charts',
    '/Nutrition': 'Nutrition',
    '/Measurements': 'Measurements',
    '/Health': 'Health',
    '/Books': 'Books',
    '/Reading': 'Book Notes',
    '/Workouts': 'Workouts',
    '/Projects': 'Projects',
    '/Money': 'Money',
    '/Abstinence': 'Abstinence',
    '/Academic': 'Academic',
    // No `/Study-Timer` entry. That route redirects to `/Timer`, so a title for
    // it would only ever be read during the redirect itself.
    '/Timer': 'Timer',
    '/Notes': 'Notes',
    // `/Settings` redirects to `/Settings/Security`, so the title for the
    // section is listed explicitly alongside App and Account rather than relying
    // on the walk-up fallback, which would label it "Settings".
    '/Settings': 'Settings',
    '/Settings/Security': 'Security',
    '/Settings/App': 'App Settings',
    '/Settings/Account': 'Account',
    '/Settings/Goals': 'Goals',
    '/Profile': 'Profile',
    '/Profile/Edit': 'Edit Profile',
};

export const getPageTitle = (pathname: string): string => {
    const path = pathname.toLowerCase().replace(/\/+$/, '');
    if (!path) return '';

    const exact = Object.keys(PAGE_TITLES).find(
        (key) => key.toLowerCase() === path
    );
    if (exact) return PAGE_TITLES[exact];

    // Walk up the path so dynamic children inherit their parent's title.
    const segments = path.split('/');
    for (let i = segments.length - 1; i > 0; i--) {
        const parent = '/' + segments.slice(1, i).join('/');
        const hit = Object.keys(PAGE_TITLES).find(
            (key) => key.toLowerCase() === parent
        );
        if (hit) return PAGE_TITLES[hit];
    }
    return '';
};
