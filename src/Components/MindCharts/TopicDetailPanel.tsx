import React, { useMemo, useState } from 'react';
import { ArrowUpRight, CalendarDays, X } from 'lucide-react';
import { MOOD_TONE_COLOR, moodLabel, moodTone } from '../../utils/moodSeries';
import type { DailyLog } from '../../services/dailyLogService';
import type { TopicInsights } from './topicInsights';
import {
    MIN_SIGNAL_RATED_DAYS,
    relatedTopicInsights,
    topicLeaf,
    unlinkedMentions,
} from './topicInsights';

interface TopicDetailPanelProps {
    insights: TopicInsights;
    /** The window's logs. Used for unlinked mentions; never stored or sent. */
    logs: readonly DailyLog[];
    /** Canonical key of the selected topic, without the `#`. */
    topicKey: string;
    onClose: () => void;
    onOpenDay: (date: string) => void;
    onSelectTopic: (key: string) => void;
}

type SortMode = 'recent' | 'lowest' | 'highest';

const fmtDay = (date: string): string =>
    new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric',
    });

const fmtRange = (first: string, last: string): string => {
    if (first === last) return fmtDay(first);
    const a = new Date(first + 'T00:00:00');
    const b = new Date(last + 'T00:00:00');
    const sameYear = a.getFullYear() === b.getFullYear();
    const left = a.toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
    });
    const right = b.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `${left} – ${right}`;
};

const fmtMood = (value: number | null): string =>
    value === null ? '—' : `${Math.round(value * 10) / 10}/10`;

const signed = (value: number): string =>
    `${value > 0 ? '+' : '−'}${Math.abs(Math.round(value * 10) / 10).toFixed(1)}`;

const deltaTone = (value: number | null): 'good' | 'bad' | 'flat' =>
    value === null || Math.abs(value) < 0.05 ? 'flat' : value > 0 ? 'good' : 'bad';

const toneColor = (value: number | null): string => {
    const tone = moodTone(value);
    return tone ? MOOD_TONE_COLOR[tone] : 'var(--chart-axis)';
};

/**
 * One topic, opened.
 *
 * The backlink list is Obsidian's idea applied to days: every entry the topic
 * appeared in, with the mood it carried, newest first by default and sortable by
 * the days that were worst. The association figures beside it are the part
 * Obsidian cannot do, because it has no mood data -- the average of the topic's
 * days against the average of the days it was absent from.
 *
 * Nothing here claims cause. A topic that co-occurs with low days may be why the
 * day was low, or may be what a low day gets written about. The wording is
 * "associated" and the sample guard is visible for exactly that reason.
 */
const TopicDetailPanel: React.FC<TopicDetailPanelProps> = ({
    insights,
    logs,
    topicKey,
    onClose,
    onOpenDay,
    onSelectTopic,
}) => {
    const topic = insights.byKey.get(topicKey);
    const related = useMemo(
        () => (topic ? relatedTopicInsights(insights, topicKey) : []),
        [insights, topic, topicKey],
    );
    const [sort, setSort] = useState<SortMode>('recent');

    const backlinks = useMemo(() => {
        if (!topic) return [];
        const rows = [...topic.backlinks];
        if (sort === 'recent') return rows;
        const rank = (value: number | null) => value === null ? 11 : value;
        if (sort === 'lowest') {
            return rows.sort((a, b) =>
                rank(a.mood) - rank(b.mood) || (a.date < b.date ? 1 : -1),
            );
        }
        return rows.sort((a, b) =>
            rank(b.mood) - rank(a.mood) || (a.date < b.date ? 1 : -1),
        );
    }, [topic, sort]);

    const timeline = useMemo(
        () => (topic ? [...topic.backlinks].sort((a, b) => (a.date < b.date ? -1 : 1)) : []),
        [topic],
    );

    const mentions = useMemo(
        () => (topic ? unlinkedMentions(insights, topicKey, logs) : []),
        [insights, topic, topicKey, logs],
    );

    if (!topic) return null;

    // A comparison needs both columns to be real samples. The topic side and the
    // baseline side are checked separately, so a subject present on almost every
    // day cannot be graded against the one day left over.
    const comparable = topic.ratedDays >= MIN_SIGNAL_RATED_DAYS
        && topic.otherRatedDays >= MIN_SIGNAL_RATED_DAYS;
    const sampleTooSmall = !comparable;
    const comparison = comparable && topic.delta !== null ? deltaTone(topic.delta) : null;

    return (
        <aside className="topic-detail" aria-label={`Topic ${topic.label}`}>
            <header className="topic-detail__head">
                <div className="topic-detail__title">
                    <span className="topic-detail__hash">#</span>
                    <h3>{topic.key}</h3>
                    <span className="topic-detail__count">
                        {topic.days} {topic.days === 1 ? 'day' : 'days'}
                    </span>
                </div>
                <button
                    type="button"
                    className="topic-detail__close"
                    onClick={onClose}
                    aria-label="Close topic"
                    data-tip="Close topic"
                >
                    <X size={15} />
                </button>
            </header>

            <p className="topic-detail__range">
                <CalendarDays size={13} aria-hidden="true" />
                {fmtRange(topic.firstDate, topic.lastDate)}
            </p>

            <div className="topic-detail__stats">
                <div className="topic-stat">
                    <span className="topic-stat__label">Average mood</span>
                    <strong className="topic-stat__value" style={{ color: toneColor(topic.mood) }}>
                        {fmtMood(topic.mood)}
                    </strong>
                    <span className={`topic-stat__hint topic-stat__hint--${comparison ?? 'flat'}`}>
                        {!comparable || topic.delta === null
                            ? 'not enough rated days on one side'
                            : `${signed(topic.delta)} vs ${fmtMood(topic.otherMood)} on other days`}
                    </span>
                </div>
                <div className="topic-stat">
                    <span className="topic-stat__label">Rated days</span>
                    <strong className="topic-stat__value">{topic.ratedDays}</strong>
                    <span className="topic-stat__hint">
                        {topic.low} low · {topic.mid} mid · {topic.high} good
                    </span>
                </div>
            </div>

            {(topic.mood !== null || topic.otherMood !== null) && (
                <div className="topic-compare" aria-hidden="true">
                    <div className="topic-compare__row">
                        <span className="topic-compare__label">#topic</span>
                        <span className="topic-compare__track">
                            <span
                                className="topic-compare__fill"
                                style={{
                                    width: `${Math.max(0, Math.min(10, topic.mood ?? 0)) * 10}%`,
                                    background: toneColor(topic.mood),
                                }}
                            />
                        </span>
                        <span className="topic-compare__value">{fmtMood(topic.mood)}</span>
                    </div>
                    <div className="topic-compare__row">
                        <span className="topic-compare__label">other days</span>
                        <span className="topic-compare__track">
                            <span
                                className="topic-compare__fill"
                                style={{
                                    width: `${Math.max(0, Math.min(10, topic.otherMood ?? 0)) * 10}%`,
                                    background: toneColor(topic.otherMood),
                                }}
                            />
                        </span>
                        <span className="topic-compare__value">{fmtMood(topic.otherMood)}</span>
                    </div>
                </div>
            )}

            {timeline.length > 1 && (
                <div className="topic-timeline" aria-label="Days this topic appeared, oldest to newest">
                    {timeline.map(link => (
                        <span
                            key={link.date}
                            className="topic-timeline__day"
                            style={{ background: toneColor(link.mood) }}
                            data-tip={`${fmtDay(link.date)} · ${moodLabel(link.mood)}`}
                        />
                    ))}
                </div>
            )}

            {sampleTooSmall && (
                <p className="topic-detail__sample">
                    {topic.ratedDays} rated {topic.ratedDays === 1 ? 'day' : 'days'} with the
                    topic · {topic.otherRatedDays} without. A comparison needs at least{' '}
                    {MIN_SIGNAL_RATED_DAYS} on each side; the backlinks below are still the
                    evidence.
                </p>
            )}

            <div className="topic-detail__body">
                <section className="topic-detail__section">
                    <div className="topic-detail__section-head">
                        <h4>Backlinks</h4>
                        <div className="topic-detail__sorts">
                            {(['recent', 'lowest', 'highest'] as const).map(mode => (
                                <button
                                    key={mode}
                                    type="button"
                                    onClick={() => setSort(mode)}
                                    className={
                                        'topic-detail__sort'
                                        + (sort === mode ? ' topic-detail__sort--active' : '')
                                    }
                                >
                                    {mode === 'recent' ? 'Newest' : mode === 'lowest' ? 'Worst' : 'Best'}
                                </button>
                            ))}
                        </div>
                    </div>
                    <ol className="topic-backlinks">
                        {backlinks.map(link => (
                            <li key={link.date}>
                                <button
                                    type="button"
                                    className="topic-backlink"
                                    onClick={() => onOpenDay(link.date)}
                                    data-tip={`Open the Journal for ${fmtDay(link.date)}`}
                                >
                                    <span className="topic-backlink__date">{fmtDay(link.date)}</span>
                                    <span
                                        className="topic-backlink__mood"
                                        style={{ color: toneColor(link.mood) }}
                                    >
                                        {moodLabel(link.mood)}
                                    </span>
                                    {link.excerpt && (
                                        <span className="topic-backlink__excerpt">{link.excerpt}</span>
                                    )}
                                    <span className="topic-backlink__open">
                                        Journal <ArrowUpRight size={12} aria-hidden="true" />
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ol>
                </section>

                <section className="topic-detail__section">
                    <div className="topic-detail__section-head">
                        <h4>Unlinked mentions</h4>
                        <span className="topic-detail__section-note">word present, tag missing</span>
                    </div>
                    {mentions.length === 0 ? (
                        <p className="topic-detail__none">
                            No other entry mentions “{topicLeaf(topicKey)}” without the tag.
                        </p>
                    ) : (
                        <>
                            <ul className="topic-mentions">
                                {mentions.map(mention => (
                                    <li key={mention.date}>
                                        <button
                                            type="button"
                                            className="topic-mention"
                                            onClick={() => onOpenDay(mention.date)}
                                            data-tip={`Open the Journal for ${fmtDay(mention.date)}`}
                                        >
                                            <span className="topic-mention__top">
                                                <span className="topic-mention__date">
                                                    {fmtDay(mention.date)}
                                                </span>
                                                <span
                                                    className="topic-mention__mood"
                                                    style={{ color: toneColor(mention.mood) }}
                                                >
                                                    {moodLabel(mention.mood)}
                                                </span>
                                            </span>
                                            <span className="topic-mention__excerpt">
                                                {mention.before}
                                                <mark>{mention.match}</mark>
                                                {mention.after}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            <p className="topic-detail__mention-note">
                                Suggestions only — nothing here is counted until the
                                entry carries the tag.
                            </p>
                        </>
                    )}
                </section>

                <section className="topic-detail__section">
                    <div className="topic-detail__section-head">
                        <h4>Related topics</h4>
                        <span className="topic-detail__section-note">appeared together</span>
                    </div>
                    {related.length === 0 ? (
                        <p className="topic-detail__none">
                            No other topic has shared at least two days with this one yet.
                        </p>
                    ) : (
                        <ul className="topic-related">
                            {related.map(pair => (
                                <li key={pair.key}>
                                    <button
                                        type="button"
                                        className="topic-related__item"
                                        onClick={() => onSelectTopic(pair.key)}
                                    >
                                        <span className="topic-related__label">{pair.label}</span>
                                        <span className="topic-related__meta">
                                            {pair.sharedDays} shared {pair.sharedDays === 1 ? 'day' : 'days'}
                                            {' · '}{fmtMood(pair.mood)} avg
                                        </span>
                                        {pair.delta !== null && (
                                            <span className={`topic-related__delta topic-related__delta--${deltaTone(pair.delta)}`}>
                                                {signed(pair.delta)}
                                            </span>
                                        )}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </aside>
    );
};

export default TopicDetailPanel;
