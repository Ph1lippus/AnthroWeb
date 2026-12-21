import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Download, LogOut, Menu, Settings } from 'lucide-react';
import { isTauriApp } from '../services/updateService';
import { navGroups, isNavItemActive, isNavGroupActive } from '../utils/navItems';
import type { NavItem } from '../utils/navItems';
import { useAuthSession } from '../hooks/useAuthSession';
import { supabase } from '../services/supabaseClient';

import ConfirmModal from './ConfirmModal';
import ExportRangeModal from './ExportRangeModal';
import TimerBadge from './Timer/TimerBadge';
import { preloadRoute } from '../utils/routePreloaders';

interface TooltipState {
    label: string;
    top: number;
}

const SHOW_DELAY = 120;
/** Gap between the icon and the menu, and the space kept off the window edges. */
const GAP = 8;
const MARGIN = 8;
/**
 * The menu's size, for the frame before it has been measured.
 *
 * Two rows and the padding around them, and the widest of them. Only ever used to
 * place the panel in the layout effect; the real measurement overrides it before
 * the panel is painted, so this is a guess that is corrected rather than a value
 * that has to be kept in step with the stylesheet.
 */
const MENU_HEIGHT = 84;
const MENU_WIDTH = 176;

/**
 * Where the panel goes, given the button's rect and the panel's own size.
 *
 * Right of the icon and level with its top, clamped inside the window. The button is
 * the last row of the rail, so upwards is the only room there is -- which is why the
 * panel's height has to be known before it can be placed at all, and why the height
 * passed in is an estimate on the first pass and the real measurement on the second.
 *
 * Null when there is no button to place against.
 */
const nextPos = (button: HTMLButtonElement | null, height: number, width: number) => {
    const anchor = button?.getBoundingClientRect();
    if (!anchor) return null;
    return {
        top: Math.max(
            MARGIN,
            Math.min(anchor.top - GAP - height, window.innerHeight - height - MARGIN),
        ),
        left: Math.max(
            MARGIN,
            Math.min(anchor.right + GAP, window.innerWidth - width - MARGIN),
        ),
    };
};

/**
 * The previous position when the new one is the same, so that setting it is a no-op.
 *
 * This is what makes the correction effect settle. `setPos` with a fresh object is
 * never equal to the previous one, so an effect that watches `pos` and writes a fresh
 * object on every pass re-triggers for ever, until React gives up on the nesting
 * depth and the panel never appears at all. Handing back the old object when nothing
 * moved turns the correction into a no-op instead.
 */
const nextPosIfMoved = (
    current: { top: number; left: number } | null,
    next: { top: number; left: number },
) => (current && current.top === next.top && current.left === next.left ? current : next);

/**
 * Desktop navigation: a full-height left rail at >=1024px. It replaces the
 * bottom bar on large screens, where twelve items were stretched across the full
 * width and ate into the vertical space of every page. Icons only.
 *
 * Three zones, top to bottom: the deadline warning, the pages, and the settings
 * menu. The top and bottom were the top navbar's job and came here when it went.
 *
 * The tooltip and the settings menu are portalled to <body> and positioned with
 * fixed coordinates because the rail scrolls (`overflow-y: auto`), which forces
 * `overflow-x` to `auto` and clips anything positioned inside it that reaches out
 * to the right of a 3.75rem rail. The menu was inline and was clipped by its own
 * container, so it opened below the page rather than over it. Native `title` was
 * replaced because it shows after a long delay, ignores keyboard focus styling
 * and renders in the OS style instead of the app's.
 */
const SidebarNav: React.FC = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const { user } = useAuthSession();
    const queryClient = useQueryClient();
    const [tooltip, setTooltip] = useState<TooltipState | null>(null);
    const showTimer = useRef<number | null>(null);

    // A group's flyout. Portalled and placed against the icon for the same
    // reason the settings menu is: the rail scrolls, so anything positioned
    // inside it is clipped when it reaches past the 3.75rem column.
    const [flyout, setFlyout] = useState<{ group: NavItem; top: number; left: number } | null>(null);
    const flyoutTimer = useRef<number | null>(null);

    const cancelFlyoutClose = useCallback(() => {
        if (flyoutTimer.current !== null) {
            window.clearTimeout(flyoutTimer.current);
            flyoutTimer.current = null;
        }
    }, []);

    const closeFlyout = useCallback(() => {
        cancelFlyoutClose();
        setFlyout(null);
    }, [cancelFlyoutClose]);

    // A short grace period rather than closing immediately: the gap between the
    // icon and the panel is real pixels, and closing on leave would make the
    // list impossible to reach with a mouse.
    const scheduleFlyoutClose = useCallback(() => {
        cancelFlyoutClose();
        flyoutTimer.current = window.setTimeout(() => setFlyout(null), 140);
    }, [cancelFlyoutClose]);

    const openFlyout = useCallback((group: NavItem, el: HTMLElement) => {
        if (!group.children?.length) return;
        cancelFlyoutClose();
        const rect = el.getBoundingClientRect();
        // Height is estimated from the row count before the panel has been
        // measured; the estimate only needs to be good enough to keep it on
        // screen, and the real height is close to it.
        const height = group.children.length * 34 + 46;
        setFlyout({
            group,
            top: Math.max(MARGIN, Math.min(rect.top, window.innerHeight - height - MARGIN)),
            left: rect.right + GAP,
        });
    }, [cancelFlyoutClose]);

    useEffect(() => () => {
        if (flyoutTimer.current !== null) window.clearTimeout(flyoutTimer.current);
    }, []);

    // A route change means the choice has been made; leaving the panel floating
    // over the destination would be a second navigation prompt. Resetting during
    // render -- the sanctioned "adjust state when a prop changes" pattern -- is
    // used instead of an effect, because an effect would write state a frame
    // after the new page had already painted underneath the stale panel.
    const [navPath, setNavPath] = useState(location.pathname);
    if (navPath !== location.pathname) {
        setNavPath(location.pathname);
        if (flyout) setFlyout(null);
    }

    const [menuOpen, setMenuOpen] = useState(false);
    const [topBarVisible, setTopBarVisible] = useState(() => {
        try { return localStorage.getItem('anthroweb:show-top-bar') === '1'; } catch { return false; }
    });
    const [logoutConfirm, setLogoutConfirm] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

    const toggleMenu = useCallback(() => {
        if (menuOpen) {
            setMenuOpen(false);
            setPos(null);
            return;
        }
        setMenuOpen(true);
        // Placed before the panel exists, from the button and the estimated size,
        // so the panel is drawn where it belongs on its first frame rather than at
        // the top left corner of the page until the effect corrects it.
        setPos(nextPos(menuButtonRef.current, MENU_HEIGHT, MENU_WIDTH));
    }, [menuOpen]);

    // Corrected once the panel is on screen and can be measured. A layout effect so
    // the correction lands before the paint.
    useLayoutEffect(() => {
        if (!menuOpen) return;
        const measured = nextPos(
            menuButtonRef.current,
            dropdownRef.current?.offsetHeight ?? MENU_HEIGHT,
            dropdownRef.current?.offsetWidth ?? MENU_WIDTH,
        );
        if (!measured) return;
        setPos(current => nextPosIfMoved(current, measured));
    }, [menuOpen]);

    // A pending timer must never fire after the pointer has already left.
    useEffect(() => () => {
        if (showTimer.current !== null) window.clearTimeout(showTimer.current);
    }, []);

    const open = useCallback((label: string, el: HTMLElement) => {
        if (showTimer.current !== null) window.clearTimeout(showTimer.current);
        showTimer.current = window.setTimeout(() => {
            const rect = el.getBoundingClientRect();
            setTooltip({ label, top: rect.top + rect.height / 2 });
        }, SHOW_DELAY);
    }, []);

    const close = useCallback(() => {
        if (showTimer.current !== null) window.clearTimeout(showTimer.current);
        setTooltip(null);
    }, []);

    // Escape closes, and so does a pointerdown anywhere else. Capture phase,
    // because the rail scrolls and the menu is portalled out of it.
    useEffect(() => {
        if (!menuOpen) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setMenuOpen(false);
                closeFlyout();
                menuButtonRef.current?.focus();
            }
        };
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node;
            if (dropdownRef.current?.contains(target)) return;
            if (menuButtonRef.current?.contains(target)) return;
            setMenuOpen(false);
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onDown, true);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('mousedown', onDown, true);
        };
    }, [menuOpen, closeFlyout]);

    if (!user) return null;

    const doSignOut = async () => {
        setSigningOut(true);
        await supabase.auth.signOut();
        navigate('/');
    };

    return (
        <>
            <nav className="sidebar-nav" aria-label="Main sections">

                <div className="sidebar-nav-list">
                    {navGroups.map(group => {
                        const Icon = group.icon;
                        const active = isNavGroupActive(location.pathname, group);
                        const grouped = !!group.children?.length;

                        // Groups open their primary page on click and reveal the
                        // rest on hover; the rail shows one icon per group rather
                        // than eighteen identical ones.
                        const handlers = {
                            onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
                                preloadRoute(group.to, queryClient);
                                if (grouped) {
                                    openFlyout(group, e.currentTarget);
                                    close();
                                } else {
                                    open(group.label, e.currentTarget);
                                }
                            },
                            onMouseLeave: () => {
                                close();
                                if (grouped) scheduleFlyoutClose();
                            },
                            onFocus: (e: React.FocusEvent<HTMLElement>) => {
                                preloadRoute(group.to, queryClient);
                                if (grouped) {
                                    openFlyout(group, e.currentTarget);
                                    close();
                                } else {
                                    open(group.label, e.currentTarget);
                                }
                            },
                            onBlur: () => {
                                close();
                                if (grouped) scheduleFlyoutClose();
                            },
                        };

                        if (group.external) {
                            return (
                                <a
                                    key={group.to}
                                    href={group.href}
                                    className="sidebar-nav-link"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open ${group.label} in new tab`}
                                    {...handlers}
                                >
                                    <Icon className="sidebar-nav-icon" aria-hidden="true" />
                                </a>
                            );
                        }

                        return (
                            <NavLink
                                key={group.to}
                                to={group.to}
                                className={`sidebar-nav-link${active ? ' active' : ''}`}
                                aria-current={active ? 'page' : undefined}
                                aria-label={grouped ? `${group.label} — ${group.children!.map(child => child.label).join(', ')}` : group.label}
                                {...handlers}
                            >
                                <Icon className="sidebar-nav-icon" aria-hidden="true" />
                                {grouped && <span className="sidebar-nav-group-dot" aria-hidden="true" />}
                            </NavLink>
                        );
                    })}
                </div>

                <div className="sidebar-nav-bottom">
                    <button
                        ref={menuButtonRef}
                        type="button"
                        className={`sidebar-nav-link sidebar-menu-btn${menuOpen ? ' active' : ''}`}
                        onClick={toggleMenu}
                        aria-label="Menu"
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                    >
                        <Menu className="sidebar-nav-icon" aria-hidden="true" />
                    </button>
                </div>
            </nav>

            {/* Portalled to <body> and placed against the button's own rect, because
                the rail scrolls and anything positioned inside it is clipped by it --
                see `.sidebar-menu-dropdown`. */}
            {menuOpen &&
                pos &&
                createPortal(
                    <div
                        ref={dropdownRef}
                        className="sidebar-menu-dropdown"
                        role="menu"
                        style={{ top: pos.top, left: pos.left }}
                    >
                        <button
                            type="button"
                            role="menuitem"
                            className="sidebar-menu-item"
                            onClick={() => {
                                setMenuOpen(false);
                                setExportOpen(true);
                            }}
                        >
                            <Download size={15} aria-hidden="true" />
                            Export Data
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="sidebar-menu-item"
                            onClick={() => {
                                setMenuOpen(false);
                                navigate('/Settings');
                            }}
                        >
                            <Settings size={15} aria-hidden="true" />
                            Settings
                        </button>
                        {isTauriApp() && (
                        <button
                            type="button"
                            role="menuitem"
                            className="sidebar-menu-item"
                            onClick={() => {
                                const next = !topBarVisible;
                                try { localStorage.setItem('anthroweb:show-top-bar', next ? '1' : '0'); } catch { /* ignore */ }
                                setTopBarVisible(next);
                                window.dispatchEvent(new Event('anthroweb:topbar-changed'));
                                setMenuOpen(false);
                            }}
                        >
                            {topBarVisible ? 'Hide top bar' : 'Show top bar'}
                        </button>
                        )}
                        <button
                            type="button"
                            role="menuitem"
                            className="sidebar-menu-item sidebar-menu-item--danger"
                            onClick={() => {
                                setMenuOpen(false);
                                setLogoutConfirm(true);
                            }}
                        >
                            <LogOut size={15} aria-hidden="true" />
                            Logout
                        </button>
                    </div>,
                    document.body,
                )}

            {flyout && createPortal(
                <div
                    className="sidebar-flyout"
                    role="menu"
                    aria-label={`${flyout.group.label} pages`}
                    style={{ top: flyout.top, left: flyout.left }}
                    onMouseEnter={cancelFlyoutClose}
                    onMouseLeave={scheduleFlyoutClose}
                >
                    <span className="sidebar-flyout-head">{flyout.group.label}</span>
                    {(flyout.group.children ?? []).map(child => {
                        const ChildIcon = child.icon;
                        const childActive = isNavItemActive(location.pathname, child.to);
                        return (
                            <NavLink
                                key={child.to}
                                to={child.to}
                                role="menuitem"
                                className={`sidebar-flyout-item${childActive ? ' active' : ''}`}
                                aria-current={childActive ? 'page' : undefined}
                                onMouseEnter={() => preloadRoute(child.to, queryClient)}
                                onClick={closeFlyout}
                            >
                                <ChildIcon size={15} aria-hidden="true" />
                                <span>{child.label}</span>
                                {child.to === '/Timer' && <TimerBadge />}
                            </NavLink>
                        );
                    })}
                </div>,
                document.body,
            )}

            {tooltip && createPortal(
                <div
                    className="sidebar-tooltip"
                    role="tooltip"
                    style={{ top: tooltip.top }}
                >
                    {tooltip.label}
                    <span className="sidebar-tooltip-arrow" aria-hidden="true" />
                </div>,
                document.body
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

export default SidebarNav;
