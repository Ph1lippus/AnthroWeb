import React from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import type { TopicInsights } from './topicInsights';
import { topicSignals, MIN_SIGNAL_RATED_DAYS } from './topicInsights';

interface TopicSignalsProps {
    insights: TopicInsights;
    /** Canonical key of the selected topic, without the `#`. */
    selectedKey: string | null;
    onSelect: (key: string) => void;
}

const signed = (value: number): string =>
    `${value > 0 ? '+' : '−'}${Math.abs(Math.round(value * 10) / 10).toFixed(1)}`;

const mood = (value: number | null): string =>
    value === null ? '—' : `${Math.round(value * 10) / 10}/10`;

/**
 * The two columns that answer "what drags and what lifts".
 *
 * Deliberately not a ranked list of every topic. A topic appears here only when
 * it has at least three rated days and the difference is large enough to see, so
 * the column is a shortlist of things worth looking at rather than a table of
 * every coincidence in the journal.
 */
const TopicSignals: React.FC<TopicSignalsProps> = ({ insights, selectedKey, onSelect }) => {
    const { weighs, lifts } = topicSignals(insights);

    if (insights.topics.length === 0) {
        return (
            <p className="topic-signals__empty">
                No topics yet. Add a <code>#topic</code> to a Journal entry and it will
                appear here once it has been used on a few days.
            </p>
        );
    }

    if (weighs.length === 0 && lifts.length === 0) {
        return (
            <p className="topic-signals__empty">
                No topic has {MIN_SIGNAL_RATED_DAYS} rated days on each side and a clear
                difference yet. Keep rating your days and tagging what they were about —
                the comparison needs a few rated days with the topic and a few without
                it before it can say anything honest.
            </p>
        );
    }

    const column = (
        title: string,
        tone: 'down' | 'up',
        items: typeof weighs,
        Icon: typeof TrendingDown,
    ) => (
        <div className={`topic-signals__column topic-signals__column--${tone}`}>
            <div className="topic-signals__head">
                <Icon size={14} aria-hidden="true" />
                <span>{title}</span>
            </div>
            {items.length === 0 ? (
                <p className="topic-signals__none">Nothing stands out yet.</p>
            ) : (
                <ul className="topic-signals__list">
                    {items.map(topic => (
                        <li key={topic.key}>
                            <button
                                type="button"
                                className={
                                    'topic-signal'
                                    + (selectedKey === topic.key ? ' topic-signal--active' : '')
                                }
                                onClick={() => onSelect(topic.key)}
                            >
                                <span className="topic-signal__top">
                                    <span className="topic-signal__label">{topic.label}</span>
                                    <span className="topic-signal__delta">
                                        {topic.delta === null ? '—' : signed(topic.delta)}
                                    </span>
                                </span>
                                <span className="topic-signal__track" aria-hidden="true">
                                    <span
                                        className="topic-signal__fill"
                                        style={{ width: `${Math.max(0, Math.min(10, topic.mood ?? 0)) * 10}%` }}
                                    />
                                    {topic.otherMood !== null && (
                                        <span
                                            className="topic-signal__baseline"
                                            style={{ left: `${Math.max(0, Math.min(10, topic.otherMood)) * 10}%` }}
                                        />
                                    )}
                                </span>
                                <span className="topic-signal__meta">
                                    {mood(topic.mood)} on {topic.ratedDays} rated
                                    {topic.ratedDays === 1 ? ' day' : ' days'}
                                    {topic.otherMood !== null
                                        ? ` · ${mood(topic.otherMood)} on ${topic.otherRatedDays} without`
                                        : ''}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );

    return (
        <div className="topic-signals">
            {column('Weighs on mood', 'down', weighs, TrendingDown)}
            {column('Lifts mood', 'up', lifts, TrendingUp)}
        </div>
    );
};

export default TopicSignals;
