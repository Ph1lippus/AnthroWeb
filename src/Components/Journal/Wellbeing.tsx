import React, { useState } from 'react';
import { Sunrise, Sun, Moon } from 'lucide-react';
import {
    WELLBEING_FACTORS,
    WELLBEING_SLOTS,
    factorColor,
    readingFor,
    readingIndex,
    wellbeingColor,
    wellbeingLabel,
    withWellbeingValue,
} from '../../utils/wellbeing';
import type {
    WellbeingFactorKey,
    WellbeingReadings,
    WellbeingSlot,
} from '../../utils/wellbeing';
import { timeOfDayForHour } from '../../utils/timeOfDay';

interface WellbeingScaleProps {
    factor: WellbeingFactorKey;
    value: number | null;
    label: string;
    onChange: (value: number | null) => void;
}

/**
 * The 1-10 control for one factor in one slot.
 *
 * Same stepped shape as `MoodScale` on purpose: two rating controls side by side
 * that behaved differently would make the rail feel assembled from two products.
 * The tint is the factor's own, though -- a high anxiety score fills red, a high
 * energy score fills green -- because "10" means opposite things for those two.
 */
const WellbeingScale: React.FC<WellbeingScaleProps> = ({ factor, value, label, onChange }) => {
    const active = value ?? 0;
    const color = factorColor(factor, value);

    return (
        <div
            className="mood-scale wellbeing-scale"
            role="group"
            aria-label={label}
            style={{ '--mood-color': color } as React.CSSProperties}
        >
            {Array.from({ length: 10 }, (_, i) => i + 1).map(step => {
                const filled = active >= step;
                const isValue = value === step;
                return (
                    <button
                        key={step}
                        type="button"
                        className={
                            'mood-scale-btn'
                            + (filled ? ' mood-scale-btn--active' : '')
                            + (isValue ? ' mood-scale-btn--current' : '')
                        }
                        onClick={() => onChange(isValue ? null : step)}
                        data-tip={`${label} ${step} of 10`}
                        aria-label={`${label} ${step} out of 10`}
                        aria-pressed={isValue}
                    >
                        {step}
                    </button>
                );
            })}
        </div>
    );
};

interface WellbeingPanelProps {
    readings: WellbeingReadings;
    onChange: (next: WellbeingReadings) => void;
}

const SLOT_ICONS: Record<WellbeingSlot, typeof Sunrise> = {
    morning: Sunrise,
    afternoon: Sun,
    evening: Moon,
};

/**
 * The journal's three-slot wellbeing editor.
 *
 * A slot selector rather than twenty-one scales at once. The rail is narrow and
 * would otherwise be three screens tall, and the time of day is already the
 * question -- the tab opens on the current check-in slot, so rating at 10pm
 * starts in the evening rather than the morning. Each tab keeps its own seven
 * answers -- mood plus the six factors -- so switching is a view change rather
 * than a write.
 */
const WellbeingPanel: React.FC<WellbeingPanelProps> = ({ readings, onChange }) => {
    const [slot, setSlot] = useState<WellbeingSlot>(() => timeOfDayForHour(new Date().getHours()));
    const current = readingFor({ wellbeing_readings: readings }, slot);
    const score = readingIndex(current);
    const slotDefinition = WELLBEING_SLOTS.find(entry => entry.key === slot)!;

    return (
        <section className="journal-wellbeing" aria-label="Wellbeing readings">
            <div className="journal-wellbeing__head">
                <span className="journal-wellbeing__title">Wellbeing</span>
                <span
                    className="journal-wellbeing__score"
                    style={score == null ? undefined : { color: wellbeingColor(score) }}
                >
                    {score == null ? 'Not rated' : wellbeingLabel(score)}
                </span>
            </div>

            <div className="journal-wellbeing__tabs" role="tablist" aria-label="Wellbeing reading">
                {WELLBEING_SLOTS.map(({ key, label, short }) => {
                    const Icon = SLOT_ICONS[key];
                    const rated = readingIndex(readings[key]) !== null;
                    const selected = key === slot;
                    return (
                        <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            className={
                                'journal-wellbeing__tab'
                                + (selected ? ' journal-wellbeing__tab--active' : '')
                                + (rated ? ' journal-wellbeing__tab--rated' : '')
                            }
                            onClick={() => setSlot(key)}
                            data-tip={`${label} wellbeing`}
                        >
                            <Icon size={12} aria-hidden="true" />
                            <span className="journal-wellbeing__tab-short">{short}</span>
                            <span className="sr-only">{label}</span>
                        </button>
                    );
                })}
            </div>

            <div className="journal-wellbeing__factors">
                {WELLBEING_FACTORS.map(factor => {
                    const value = current[factor.key] ?? null;
                    return (
                        <div className="journal-wellbeing__factor" key={factor.key}>
                            <div className="journal-wellbeing__factor-head">
                                <span className="journal-wellbeing__factor-label" data-tip={factor.hint}>
                                    {factor.label}
                                </span>
                                <span
                                    className={'journal-wellbeing__factor-value' + (value == null ? ' is-empty' : '')}
                                    style={value == null ? undefined : { color: factorColor(factor.key, value) }}
                                >
                                    {value ?? '—'}
                                </span>
                            </div>
                            <WellbeingScale
                                factor={factor.key}
                                value={value}
                                label={`${slotDefinition.label} ${factor.label.toLowerCase()}`}
                                onChange={next => onChange(withWellbeingValue(readings, slot, factor.key, next))}
                            />
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

export default WellbeingPanel;
