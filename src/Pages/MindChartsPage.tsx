import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Title from '../Components/Title';
import { DEFAULT_RANGE, RANGES } from '../Components/Dashboard/dateRange';
import type { DateRange } from '../Components/Dashboard/dateRange';
import { useDailyLogs } from '../hooks/useDailyLogs';
import { useUserSettings } from '../hooks/useUserSettings';
import { useBootHold } from '../services/bootScreen';
import LoadingBar from '../Components/LoadingBar';
import MoodStatCards from '../Components/MindCharts/MoodStatCards';
import MoodBandChart from '../Components/MindCharts/MoodBandChart';
import TopicNetwork from '../Components/MindCharts/TopicNetwork';
import TopicDetailPanel from '../Components/MindCharts/TopicDetailPanel';
import TopicSignals from '../Components/MindCharts/TopicSignals';
import { buildTopicInsights } from '../Components/MindCharts/topicInsights';
import { rangeStart } from '../Components/MindCharts/range';
import { buildTopicAliasMap, normalizeTopicAliases } from '../utils/topicAliases';
import { ChevronLeft } from 'lucide-react';

/**
 * Where the journal's ratings and topics go.
 *
 * The journal page collects three things per day -- ratings for the day's
 * halves and a set of topic anchors -- and this is the view of the *pattern*:
 * how much a typical day moves between its halves, which half is doing the
 * damage, and which subjects keep coming back.
 *
 * Everything on the page reads one query, the daily-log list the dashboard
 * already keeps warm, so opening it costs no request of its own.
 */
const MindChartsPage: React.FC = () => {
    const navigate = useNavigate();
    const { logs, isLoading } = useDailyLogs();
    const { settings } = useUserSettings();
    const [range, setRange] = useState<DateRange>(DEFAULT_RANGE);
    const [selectedTopic, setSelectedTopic] = useState<string | null>(null);

    useBootHold(isLoading);

    /**
     * The list is nullable until it arrives. An empty array would be the same
     * thing as a user with no entries, and the tiles would then claim a low mood
     * about a query that has not run yet -- so the two are kept distinct and the
     * page waits.
     */
    const rows = useMemo(() => logs ?? [], [logs]);

    // The network wants a concrete day count; "All Time" is a very large window
    // rather than a special case inside the graph builder.
    //
    // It is scoped by the same date boundary the tiles, the band chart and the
    // insights use, then handed to the graph as its own length. Passing the raw
    // list with a day count would let the graph count *entries* from the newest
    // one while every other panel counted *days since a date*, so a bubble could
    // be clickable with no insight row behind it.
    const scopedRows = useMemo(() => {
        const start = rangeStart(range.days);
        return start === null ? rows : rows.filter(log => log.log_date >= start);
    }, [rows, range.days]);
    const networkDays = Math.max(1, scopedRows.length);

    /**
     * The alias table that folds different spellings of one subject into one
     * bubble. Settings is a separate query, so the page renders from the
     * canonical labels first and merges the moment the table arrives -- the
     * result is the same derivation, not a second pass with different numbers.
     */
    const aliases = useMemo(
        () => normalizeTopicAliases(settings?.journal_aliases),
        [settings?.journal_aliases],
    );
    const aliasMap = useMemo(() => buildTopicAliasMap(aliases), [aliases]);

    /**
     * The statistical view of the same window the graph draws.
     *
     * One derivation, used by the detail panel and the signal columns, so a
     * topic's backlinks, its delta and the bubble's count can never come from
     * different date ranges.
     */
    const insights = useMemo(
        () => buildTopicInsights(rows, range.days, aliases),
        [rows, range.days, aliases],
    );

    // The graph's selection is a node id (`topic:work`); the insight modules
    // speak in canonical keys (`work`). One small translation at the boundary
    // keeps every other interface unambiguous.
    const selectedKey = selectedTopic?.startsWith('topic:')
        ? selectedTopic.slice('topic:'.length)
        : null;

    const selectTopicKey = useCallback((key: string) => {
        setSelectedTopic(`topic:${key}`);
    }, []);

    const openDay = useCallback((date: string) => {
        navigate(`/Journal?date=${encodeURIComponent(date)}`);
    }, [navigate]);

    if (isLoading) return <LoadingBar show blocking label="Loading mind charts" />;

    return (
        <>
            <Title title="Mind Charts" />
            <div className="page-main-with-secondary mind-charts-wrapper">
                <div className="dashboard-section">
                    <div className="mind-charts-head">
                        <div className="flex gap-2 flex-wrap">
                            <button onClick={() => navigate('/Journal')} className="btn-action">
                                <ChevronLeft size={14} className="mr-1" />Journal
                            </button>
                        </div>
                        <div className="metric-range-pills">
                            {RANGES.map(r => (
                                <button
                                    key={r.label}
                                    type="button"
                                    onClick={() => {
                                        setRange(r);
                                        setSelectedTopic(null);
                                    }}
                                    className={'metric-range-pill' + (range.label === r.label ? ' metric-range-pill--active' : '')}
                                >
                                    {r.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <MoodStatCards logs={rows} maxDays={range.days} />

                    <section className="analysis-card mind-charts-panel">
                        <header className="mind-charts-panel-head">
                            <h3>Morning and evening</h3>
                            <span>The band between the two ratings is the day's swing.</span>
                        </header>
                        <MoodBandChart logs={rows} range={range} height={320} />
                    </section>

                    <section className="analysis-card mind-charts-panel">
                        <header className="mind-charts-panel-head">
                            <h3>Topics</h3>
                            <span>
                                Type <code>#topic</code> in a Journal entry — for example <code>#work</code> or{' '}
                                <code>#training</code>, and <code>#health/sleep</code> for a nested one.
                                Bubble size is how often the topic recurs. Click one to open its
                                backlinks and its mood association.
                                {aliases.length > 0 && (
                                    <> {aliases.length} {aliases.length === 1 ? 'alias folds' : 'aliases fold'} alternate spellings into their canonical topic.</>
                                )}
                            </span>
                        </header>
                        <div className={`mind-topics-layout${selectedKey ? ' mind-topics-layout--detail' : ''}`}>
                            <div className="mind-topics-graph">
                                <TopicNetwork
                                    logs={scopedRows}
                                    maxDays={networkDays}
                                    minTopicCount={2}
                                    aliasMap={aliasMap}
                                    selected={selectedTopic}
                                    onSelect={setSelectedTopic}
                                />
                            </div>
                            {selectedKey && (
                                <TopicDetailPanel
                                    key={selectedKey}
                                    insights={insights}
                                    logs={scopedRows}
                                    topicKey={selectedKey}
                                    onClose={() => setSelectedTopic(null)}
                                    onOpenDay={openDay}
                                    onSelectTopic={selectTopicKey}
                                />
                            )}
                        </div>
                    </section>

                    <section className="analysis-card mind-charts-panel">
                        <header className="mind-charts-panel-head">
                            <h3>What travels with your mood</h3>
                            <span>
                                Topics compared with the rated days they were absent from.
                                A difference under 0.5, or fewer than three rated days on
                                either side, is not ranked.
                            </span>
                        </header>
                        <TopicSignals
                            insights={insights}
                            selectedKey={selectedKey}
                            onSelect={selectTopicKey}
                        />
                    </section>
                </div>
            </div>
        </>
    );
};

export default MindChartsPage;
