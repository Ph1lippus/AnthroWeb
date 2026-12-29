import React, { useEffect, useState, useCallback, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Menu, CalendarCheck, Apple, Dumbbell, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { navItems, isNavItemActive } from '../utils/navItems';
import { useAuthSession } from '../hooks/useAuthSession';
import { useAcademicAlerts } from '../hooks/useAcademicAlerts';
import { preloadRoute } from '../utils/routePreloaders';

// The four most-used pages get a dedicated slot; the menu icon opens a small
// page-name menu above it.
const PRIMARY_ITEMS: Array<{ to: string; label: string; icon: LucideIcon }> = [
    { to: '/Daily-Log', label: 'Daily Log', icon: CalendarCheck },
    { to: '/Nutrition', label: 'Nutrition', icon: Apple },
    { to: '/Workouts', label: 'Workouts', icon: Dumbbell },
    { to: '/Money', label: 'Money', icon: Wallet },
];

const PRIMARY_PATHS = PRIMARY_ITEMS.map((item) => item.to);

const MobileNavbar: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user } = useAuthSession();
    const queryClient = useQueryClient();
    const [moreForPath, setMoreForPath] = useState<string | null>(null);
    const moreOpen = moreForPath === location.pathname;
    const menuBtnRef = useRef<HTMLButtonElement>(null);
    const [menuPos, setMenuPos] = useState<{ right: number; bottom: number } | null>(null);
    const openMore = useCallback(() => {
        const r = menuBtnRef.current?.getBoundingClientRect();
        if (r) setMenuPos({ right: Math.max(8, window.innerWidth - r.right), bottom: Math.max(8, window.innerHeight - r.top + 10) });
        setMoreForPath(location.pathname);
    }, [location.pathname]);
    const closeMore = useCallback(() => setMoreForPath(null), []);

    const { data: alerts } = useAcademicAlerts();
    const hasUrgentDeadline = (alerts ?? []).some(alert => alert.urgent);

    useEffect(() => {
        if (!moreOpen) return;
        const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMore(); };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [moreOpen, closeMore]);

    if (!user) return null;

    const goTo = (to: string) => {
        closeMore();
        navigate(to);
    };

    return (
        <>
            <nav className="mobile-navbar" aria-label="Mobile navigation">
                {PRIMARY_ITEMS.map(item => {
                    const Icon = item.icon;
                    const active = isNavItemActive(location.pathname, item.to);
                    return (
                        <NavLink
                            key={item.to}
                            to={item.to}
                            onMouseEnter={() => preloadRoute(item.to, queryClient)}
                            onFocus={() => preloadRoute(item.to, queryClient)}
                            className={`mobile-navbar-link${active ? ' active' : ''}`}
                            aria-label={item.label}
                            aria-current={active ? 'page' : undefined}
                        >
                            <Icon className="mobile-navbar-icon" size={28} strokeWidth={2} />
                        </NavLink>
                    );
                })}
                <button
                    ref={menuBtnRef}
                    type="button"
                    className="mobile-navbar-link mobile-navbar-menu-btn"
                    onClick={moreOpen ? closeMore : openMore}
                    aria-label="More pages"
                    aria-expanded={moreOpen}
                    aria-haspopup="menu"
                >
                    <Menu className="mobile-navbar-icon" size={28} strokeWidth={2} />
                    {hasUrgentDeadline && <span className="mobile-navbar-dot" aria-hidden="true" />}
                </button>
            </nav>

            {moreOpen && menuPos && (
                <>
                    <div className="mobile-more-backdrop" onClick={closeMore} />
                    <div
                        className="mobile-more-modal"
                        role="menu"
                        aria-label="Pages"
                        style={{ right: menuPos.right, bottom: menuPos.bottom }}
                    >
                        <div className="mobile-more-title">Menu</div>
                        {navItems.filter(item => !item.external && !PRIMARY_PATHS.includes(item.to)).map(item => {
                            const active = isNavItemActive(location.pathname, item.to);
                            const Icon = item.icon;
                            return (
                                <button
                                    key={item.to}
                                    type="button"
                                    role="menuitem"
                                    className={`mobile-more-link${active ? ' active' : ''}`}
                                    onMouseEnter={() => preloadRoute(item.to, queryClient)}
                                    onFocus={() => preloadRoute(item.to, queryClient)}
                                    onClick={() => goTo(item.to)}
                                >
                                    <Icon size={20} strokeWidth={2} className="mr-2" />
                                    <span>{item.label}</span>
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            role="menuitem"
                            className="mobile-more-link"
                            onClick={() => goTo('/Settings')}
                        >
                            <span>Settings</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="mobile-more-link mobile-more-link--danger"
                            onClick={() => { /* Handle logout */ }}
                        >
                            <span>Logout</span>
                        </button>
                    </div>
                </>
            )}
        </>
    );
};

export default MobileNavbar;
