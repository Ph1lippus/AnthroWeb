import React from 'react';
import { LocateFixed } from 'lucide-react';
import {
    setNoteAlarmFollow,
    useNoteAlarmFollow,
} from '../../utils/noteAlarmSettings';

/**
 * Turns "keep the current alarm in view" on for the open page.
 *
 * It sits beside the alarm pill because it only means anything on a page whose
 * alarms are on, and it is a display preference rather than a page property:
 * one switch, remembered on this device, applied to whichever alarm-enabled
 * page is opened.
 */
const NoteAlarmFollowButton: React.FC = () => {
    const following = useNoteAlarmFollow();

    return (
        <button
            type="button"
            className={`note-alarm-follow${following ? ' note-alarm-follow--on' : ''}`}
            onClick={() => setNoteAlarmFollow(!following)}
            data-tip={following
                ? 'Stop following the current alarm'
                : 'Follow the current alarm as the page scrolls in time'}
            aria-label={following
                ? 'Stop following the current alarm'
                : 'Follow the current alarm'}
            aria-pressed={following}
        >
            <LocateFixed size={13} />
        </button>
    );
};

export default NoteAlarmFollowButton;
