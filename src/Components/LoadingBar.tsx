import React from 'react';

interface LoadingBarProps {
    /** Announce the status. */
    show: boolean;
    /** Announce only full-page loads (route preparation), not background updates. */
    blocking?: boolean;
    /** Optional status label. Defaults to a generic 'Loading'. */
    label?: string;
}

/**
 * App-wide loading status, announced to screen readers only.
 *
 * There is no visual loader: nothing covers the page while a route or its
 * data loads, so the shell and the app's real background stay visible until
 * content is ready. This component's only job is to make that wait legible
 * to assistive tech, via a polite live-region announcement.
 */
const LoadingBar: React.FC<LoadingBarProps> = ({ show, blocking = false, label = 'Loading' }) => {
    if (!show || !blocking) return null;

    return (
        <div className="sr-only" role="status" aria-live="polite">{label}</div>
    );
};

export default LoadingBar;
