import React, { useEffect, useState, useCallback } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Download, LogOut, Menu, Settings } from 'lucide-react';
import { navGroups, isNavGroupActive } from '../utils/navItems';
import type { NavItem } from '../utils/navItems';
import TimerBadge from './Timer/TimerBadge';
import { useAuthSession } from '../hooks/useAuthSession';
import { useAcademicAlerts } from '../hooks/useAcademicAlerts';
import { supabase } from '../services/supabaseClient';
import ConfirmModal from './ConfirmModal';
import ExportRangeModal from './ExportRangeModal';
import { preloadRoute } from '../utils/routePreloaders';

// The five most-used groups get a dedicated slot; everything else -- the
// remaining groups and every group's other pages -- lives in the "More" sheet.
// A group is one slot rather than one page, so the bar keeps the same six
// targets it had before the pages were grouped.
const PRIMARY_PATHS = ['/Dashboard', '/Daily-Log', '/Measurements', '/Academic', '/Projects'];

const MobileNavbar: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user } = useAuthSession();
    const queryClient = useQueryClient();
    // The sheet records which route it was opened on and is only rendered while
    // that is still the current route, so a back/forward navigation closes it
    // without an effect.
    const [moreForPath, setMoreForPath] = useState<string | null>(null);
    const moreOpen = moreForPath === location.pathname;
    const openMore = useCallback(() => setMoreForPath(location.pathname), [location.pathname]);
    const closeMore = useCallback(() => setMoreForPath(null), []);

    // The deadline warning has no room on this bar, so it is a dot on More and
    // the dates themselves are on the Academic page behind it. Hooked here
    // rather than inside the sheet so the dot is on screen before the sheet is
    // ever opened, which is the whole point of it.
    const { data: alerts } = useAcademicAlerts();
    const hasUrgentDeadline = (alerts ?? []).some(alert => alert.urgent);

    // Settings and signing out live at the bottom of this sheet, not in navItems.
    // They were in the top navbar, which no longer exists, and navItems is a list
    // of pages -- so without these two a phone could not reach its own settings
    // or sign out at all.
    const [logoutConfirm, setLogoutConfirm] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [signingOut, setSigningOut] = useState(false);

    const doSignOut = async () => {
        setSigningOut(true);
        await supabase.auth.signOut();
        navigate('/');
    };

    useEffect(() => {
        if (!moreOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') closeMore();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [moreOpen, closeMore]);

    if (!user) return null;

    const primaryGroups = PRIMARY_PATHS
        .map(path => navGroups.find(group => group.to === path))
        .filter((group): group is NavItem => !!group);

    // Groups already on the bar contribute only their other pages to the sheet;
    // a group that has no slot contributes itself. A group with no children and
    // a slot has nothing left to show.
    const moreSections = navGroups
        .map(group => {
            const onBar = PRIMARY_PATHS.includes(group.to);
            const rows = onBar ? (group.children ?? []) : [group];
            return { group, rows, showHeading: (group.children?.length ?? 0) > 0 };
        })
        .filter(section => section.rows.length > 0);

    const goTo = (to: string) => {
        closeMore();
        navigate(to);
    };

    const renderMoreRow = ({ to, label, icon: Icon, external, href }: NavItem) =>
        external ? (
            <a
                key={to}
                className="mobile-more-link"
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={closeMore}
            >
                <Icon className="mobile-more-icon" aria-hidden="true" />
                {label}
            </a>
        ) : (
            <button
                key={to}
                className="mobile-more-link"
                type="button"
                onMouseEnter={() => preloadRoute(to, queryClient)}
                onFocus={() => preloadRoute(to, queryClient)}
                onClick={() => goTo(to)}
            >
                <Icon className="mobile-more-icon" aria-hidden="true" />
                {label}
                {/* The running timer's remaining time, on the Timer entry only.
                    In the More sheet rather than the bar itself, because Timer
                    belongs to a group and the bar shows groups. */}
                {to === '/Timer' && <TimerBadge />}
            </button>
        );

    return (
        <>
            <nav className="mobile-navbar" aria-label="Mobile navigation">
                {primaryGroups.map(group => {
                    const Icon = group.icon;
                    const label = group.label;
                    const children = group.children;
                    return (
                    <NavLink
                        key={group.to}
                        to={group.to}
                        onMouseEnter={() => preloadRoute(group.to, queryClient)}
                        onFocus={() => preloadRoute(group.to, queryClient)}
                        className={`mobile-navbar-link${isNavGroupActive(location.pathname, group) ? ' active' : ''}`}
                        aria-label={children?.length
                            ? `${label} — ${children.map(child => child.label).join(', ')}`
                            : label}
                    >
                        <Icon className="mobile-navbar-icon" size={26} strokeWidth={2} />
                        {!!children?.length && <span className="mobile-navbar-group-dot" aria-hidden="true" />}
                    </NavLink>
                    );
                })}
                <button
                    type="button"
                    className={`mobile-navbar-link${moreOpen ? ' active' : ''}`}
                    onClick={openMore}
                    aria-label="More pages"
                    aria-expanded={moreOpen}
                >
                    <Menu className="mobile-navbar-icon" size={26} strokeWidth={2} />
                    {hasUrgentDeadline && <span className="mobile-navbar-dot" aria-hidden="true" />}
                </button>
            </nav>

            {moreOpen && (
                <>
                    <div className="mobile-more-backdrop" onClick={closeMore} />
                    <div className="mobile-more-sheet" role="dialog" aria-label="More pages">
                        <div className="mobile-more-head">
                            <span className="mobile-more-title">More</span>
                            <button type="button" className="mobile-more-close" onClick={closeMore} aria-label="Close">&times;</button>
                        </div>
                        {moreSections.map(({ group, rows, showHeading }) => (
                            <div className="mobile-more-group" key={group.to}>
                                {showHeading && (
                                    <span className="mobile-more-group-title">{group.label}</span>
                                )}
                                <div className="mobile-more-grid">
                                    {rows.map(renderMoreRow)}
                                </div>
                            </div>
                        ))}

                        <div className="mobile-more-grid">
                            <button
                                type="button"
                                className="mobile-more-link"
                                onClick={() => {
                                    closeMore();
                                    setExportOpen(true);
                                }}
                            >
                                <Download className="mobile-more-icon" aria-hidden="true" />
                                Export Data
                            </button>
                            <button
                                type="button"
                                className="mobile-more-link"
                                onClick={() => goTo('/Settings')}
                            >
                                <Settings className="mobile-more-icon" aria-hidden="true" />
                                Settings
                            </button>
                            <button
                                type="button"
                                className="mobile-more-link mobile-more-link--danger"
                                onClick={() => {
                                    closeMore();
                                    setLogoutConfirm(true);
                                }}
                            >
                                <LogOut className="mobile-more-icon" aria-hidden="true" />
                                Log out
                            </button>
                        </div>
                    </div>
                </>
                )}

            <ConfirmModal
                open={logoutConfirm}
                title="Sign out"
                confirmLabel="Sign Out"
                danger
                onConfirm={() => { void doSignOut(); }}
                onCancel={() => setLogoutConfirm(false)}
                busy={signingOut}
            />
            <ExportRangeModal open={exportOpen} onClose={() => setExportOpen(false)} />
        </>
    );
};


export default MobileNavbar;
