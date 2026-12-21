import React from 'react';
import ScoreRing from './ScoreRing';
import BreakdownPanel from './BreakdownPanel';
import type { BreakdownGroup } from './BreakdownPanel';
import { getScoreColor } from '../../utils/dailyScoring';
import { wellbeingColor } from '../../utils/wellbeing';
import type { MetricScore } from '../../utils/dailyScoring';

type Category = 'sleep' | 'nutrition' | 'body' | 'habits';

interface ScoreMetricMeta {
    key: string;
    label: string;
    cat: Category;
}

interface ScoreCardProps {
    score: number;
    /**
     * The day being scored, spelled out in full. It belongs on the card rather than
     * in the row of controls above it: those pick a day, this is the day they picked.
     */
    dateLabel: string;
    /** Required only when the caller lets this card build the Daily Log groups. */
    metrics?: Record<string, MetricScore>;
    /**
     * Whether the breakdown is drawn. Owned by the page rather than by this card,
     * because the control for it lives in the row of controls above the card.
     */
    expanded: boolean;
    /**
     * Wellbeing is rated on the Journal page three times a day, and each slot's
     * seven factors (mood included) are summarised here as one oriented 1-10 index.
     * The detail strings list the factors for the tooltip, so the chip can stay
     * compact while still making the reading inspectable.
     */
    wellbeing?: {
        morning: number | null;
        afternoon: number | null;
        evening: number | null;
        avg: number | null;
        detail?: Partial<Record<'morning' | 'afternoon' | 'evening', string>>;
    };
    /**
     * A page can supply its own categories instead of the Daily Log's fixed set.
     *
     * Nutrition, Health and the other domain pages score different metrics, but
     * they should not draw a second, subtly different ring-and-breakdown panel:
     * the shape, the collapse animation and the chip styling are the shared part,
     * and the rows are the caller's. Supplying groups also means `metrics` is not
     * needed, because there is nothing left to derive.
     */
    groups?: BreakdownGroup[];
    /** Small line above the ring, e.g. "Nutrition" when the card is reused. */
    eyebrow?: string;
}

const CATEGORY_LABELS: Record<Category, string> = {
    sleep: 'Sleep',
    nutrition: 'Nutrition',
    body: 'Body Metrics',
    habits: 'Habits',
};

const CATEGORY_ORDER: Category[] = ['sleep', 'nutrition', 'body', 'habits'];

const METRIC_META: ScoreMetricMeta[] = [
    { key: 'wakeTime', label: 'Wake Time', cat: 'sleep' },
    { key: 'bedtime', label: 'Bedtime', cat: 'sleep' },
    { key: 'calories', label: 'Calories', cat: 'nutrition' },
    { key: 'protein', label: 'Protein', cat: 'nutrition' },
    { key: 'carbs', label: 'Carbs', cat: 'nutrition' },
    { key: 'fat', label: 'Fat', cat: 'nutrition' },
    { key: 'water', label: 'Water', cat: 'nutrition' },
    { key: 'measurementRecency', label: 'Measurement Recency', cat: 'body' },
    { key: 'habits', label: 'Habits', cat: 'habits' },
];

const ScoreCard: React.FC<ScoreCardProps> = ({
    score,
    dateLabel,
    metrics,
    expanded,
    wellbeing,
    groups: customGroups,
    eyebrow,
}) => {
    /*
     * Built here and handed down rather than drawn inside the panel, because the
     * category definitions are this card's business -- the panel is the shared
     * shape, and the measurements page fills the same shape with different rows.
     */
    const groups: BreakdownGroup[] = customGroups ?? CATEGORY_ORDER.map(cat => {
        const catMetrics = METRIC_META.filter(m => m.cat === cat);
        const logged = catMetrics.filter(m => metrics?.[m.key]?.logged).length;
        return {
            key: cat,
            title: CATEGORY_LABELS[cat],
            count: `${logged}/${catMetrics.length}`,
            chips: catMetrics.map(m => {
                const metric = metrics?.[m.key];
                if (!metric?.logged) {
                    return { key: m.key, label: m.label, value: '-', tone: 'missing' as const };
                }
                const color = getScoreColor(metric.score);
                return {
                    key: m.key,
                    label: m.label,
                    value: String(metric.score),
                    tone: 'value' as const,
                    color,
                };
            }),
        };
    });


    if (wellbeing && !customGroups) {
        const wellbeingChip = (
            key: string,
            label: string,
            value: number | null,
            tip?: string,
        ) => {
            if (value == null) return { key, label, value: '-', tone: 'missing' as const, tip };
            return {
                key,
                label,
                value: `${Math.round(value * 10) / 10}/10`,
                tone: 'value' as const,
                color: wellbeingColor(value),
                tip,
            };
        };
        const ratedCount = [wellbeing.morning, wellbeing.afternoon, wellbeing.evening]
            .filter(value => value != null).length;
        groups.push({
            key: 'wellbeing',
            title: 'Wellbeing',
            count: `${ratedCount}/3`,
            chips: [
                wellbeingChip('wellbeing-morning', 'Morning', wellbeing.morning, wellbeing.detail?.morning),
                wellbeingChip('wellbeing-afternoon', 'Afternoon', wellbeing.afternoon, wellbeing.detail?.afternoon),
                wellbeingChip('wellbeing-evening', 'Evening', wellbeing.evening, wellbeing.detail?.evening),
                wellbeingChip(
                    'wellbeing-avg',
                    'Average',
                    wellbeing.avg == null ? null : Math.round(wellbeing.avg * 10) / 10,
                    'Mean of the slots that were rated. Each slot index treats mood, energy and focus as good and anxiety, stress, irritability and loneliness as bad.',
                ),
            ],
            chipsClassName: 'metric-chips--stacked',
        });
    }

    return (
        <div className="daily-score-card">
            <div className="daily-score-main">
                {/* First in the DOM, so no `order` is needed to put it above the ring. */}
                {eyebrow && <span className="daily-score-eyebrow">{eyebrow}</span>}
                <span className="daily-score-info-date">{dateLabel}</span>
                <ScoreRing score={score} />
            </div>

            {/*
                Kept mounted and collapsed to nothing rather than unmounted, because
                a panel that vanishes has nothing to animate. `grid-template-rows`
                from `0fr` to `1fr` is the one height transition that works without
                measuring, and the inner wrapper carries `overflow: hidden` so the
                chips do not spill out while the rows are still collapsing.
            */}
            <BreakdownPanel expanded={expanded} groups={groups} />
        </div>
    );
};

export default ScoreCard;