import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Title from '../Components/Title';

import ConfirmModal from '../Components/ConfirmModal';
import { getCurrentUser, signOutUser } from '../services/profileService';
import { updateUserSettings } from '../services/profileService';
import { useUserSettings } from '../hooks/useUserSettings';
import LoadingSpinner from '../Components/LoadingSpinner';
import { LocalNotifications } from '@capacitor/local-notifications';
import { scheduleNotifications } from '../utils/notifications';
import { LogOut, ChevronRight } from 'lucide-react';
import { useBootHold } from '../services/bootScreen';
import { useInlineError } from '../Components/Feedback/useNotice';

const AccountPage: React.FC = () => {
    const navigate = useNavigate();
    const [email, setEmail] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const [, raiseError, clearError] = useInlineError();
    const { settings, refetch } = useUserSettings();

    const patchSettings = async (patch: Record<string, unknown>) => {
        try {
            await updateUserSettings({ ...settings, ...patch } as any);
            await refetch();
            
            if (patch.notifications_enabled) {
                await scheduleNotifications();
            } else if (patch.notifications_enabled === false) {
                await LocalNotifications.cancelAll();
            }
        } catch (err) {
            raiseError('Failed to update settings');
        }
    };

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            try {
                const user = await getCurrentUser();
                if (!cancelled) {
                    setEmail(user?.email ?? '');
                }
            } finally {
                // The `cancelled` guard stays on `setEmail` only. The flag has to
                // clear unconditionally: a rejected `getCurrentUser()` would
                // otherwise skip it and pin both the inline spinner and the
                // boot hold. Unmounting releases the hold on its own.
                setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, []);

    // The email loads with a raw await the app-level boot gate cannot see, so
    // without this the splash lifts on top of the inline spinner below.
    useBootHold(loading);

    const handleSignOut = async () => {
        setSigningOut(true);
        clearError();
        try {
            await signOutUser();
            navigate('/');
        } catch (err) {
            raiseError(err instanceof Error ? err.message : 'Sign out failed. Please try again.');
            setSigningOut(false);
        }
    };

    return (
        <>
            <Title title="Account" />
            <div className="settings-container">
                <div className="settings-header">
                    <div className="settings-subtitle">
                        {loading ? <LoadingSpinner inline label="Loading account" /> : email}
                    </div>
                </div>

                <div className="settings-list">
                    <button className="settings-item" onClick={() => setConfirmOpen(true)}>
                        <LogOut />
                        <div className="settings-item-content">
                            <span className="settings-item-title">Sign Out</span>
                            <span className="settings-item-description">Sign out of AnthroWeb on this device</span>
                        </div>
                        <div className="settings-item-arrow">
                            <ChevronRight />
                        </div>
                    </button>
                    <button className="settings-item" onClick={() => patchSettings({ notifications_enabled: !settings?.notifications_enabled })}>
                        <div className="settings-item-content">
                            <span className="settings-item-title">Enable Notifications</span>
                            <span className="settings-item-description">Receive daily reminders for habits and logs</span>
                        </div>
                        <input
                            type="checkbox"
                            checked={!!settings?.notifications_enabled}
                            readOnly
                        />
                    </button>
                </div>
            </div>

            <ConfirmModal
                open={confirmOpen}
                title="Sign Out"
                confirmLabel="Sign Out"
                danger
                busy={signingOut}
                onConfirm={handleSignOut}
                onCancel={() => setConfirmOpen(false)}
            />
        </>
    );
};

export default AccountPage;


