import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Hash, Pencil, Plus, Trash2, X } from 'lucide-react';
import Title from '../Components/Title';
import { useUserSettings } from '../hooks/useUserSettings';
import { useDailyLogs } from '../hooks/useDailyLogs';
import { updateUserSettings } from '../services/profileService';
import { queryKeys } from '../utils/queryKeys';
import { normalizeTopicLabel } from '../utils/journalContent';
import {
    buildTopicAliasMap,
    canonicalTopicLabel,
    hasTopicAliasCycle,
    normalizeTopicAliases,
} from '../utils/topicAliases';
import type { TopicAlias } from '../utils/topicAliases';
import { topicLabelsForLog } from '../Components/MindCharts/graph';

/**
 * The vocabulary of the journal's topic system.
 *
 * Tags are typed in prose, so the same subject picks up several spellings over
 * time. An alias here is a standing decision that two spellings are one
 * subject. It is applied when an entry is saved (the stored `journal_links` use
 * the canonical spelling) and again when Mind Charts reads, so old rows merge
 * without rewriting the prose the user wrote.
 */
const JournalSettingsPage: React.FC = () => {
    const queryClient = useQueryClient();
    const { settings, refetch } = useUserSettings();
    const { logs } = useDailyLogs();

    const aliases = useMemo(
        () => normalizeTopicAliases(settings?.journal_aliases),
        [settings?.journal_aliases],
    );
    const aliasMap = useMemo(() => buildTopicAliasMap(aliases), [aliases]);

    /**
     * Existing canonical topics, ranked by use.
     *
     * The alias target is picked from this list rather than typed freehand in
     * the common case. The field is still an input with a datalist, because a
     * topic whose entries are old or temporarily outside the daily-log query
     * must remain addressable.
     */
    const topics = useMemo(() => {
        const counts = new Map<string, number>();
        for (const log of logs ?? []) {
            for (const label of topicLabelsForLog(log, aliasMap)) {
                counts.set(label, (counts.get(label) ?? 0) + 1);
            }
        }
        for (const alias of aliases) {
            // The datalist offers the topic the entry will actually count as,
            // not an intermediate link in a chain.
            const topic = canonicalTopicLabel(alias.topic, aliasMap) ?? alias.topic;
            if (!counts.has(topic)) counts.set(topic, 0);
        }
        return [...counts.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([label]) => label);
    }, [logs, aliases, aliasMap]);

    const [aliasInput, setAliasInput] = useState('');
    const [topicInput, setTopicInput] = useState('');
    const [editingAlias, setEditingAlias] = useState<string | null>(null);
    const [editTopicInput, setEditTopicInput] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const save = async (next: TopicAlias[]) => {
        if (!settings || saving) return;
        setSaving(true);
        setError(null);
        try {
            await updateUserSettings({ ...settings, journal_aliases: next });
            await queryClient.invalidateQueries({ queryKey: queryKeys.userSettings });
            refetch();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save aliases.');
        } finally {
            setSaving(false);
        }
    };

    const addAlias = () => {
        const alias = normalizeTopicLabel(aliasInput);
        // Fold the target through the aliases already configured, so a chain
        // (`job -> work`, `work -> career`) is stored as the one decision it
        // means rather than as a second hop nobody will remember.
        const topic = canonicalTopicLabel(normalizeTopicLabel(topicInput), aliasMap);

        if (!alias) return setError('Type a valid alias, for example job.');
        if (!topic) return setError('Type the canonical topic, for example work.');
        if (alias === topic) return setError('An alias has to differ from its topic.');
        if (aliases.some(entry => entry.alias === alias)) {
            return setError(`#${alias} is already an alias.`);
        }

        const next = [...aliases, { alias, topic }];
        if (hasTopicAliasCycle(next)) {
            return setError('That would make two topics point at each other.');
        }

        setAliasInput('');
        setTopicInput('');
        void save(next);
    };

    const updateAlias = (entry: TopicAlias) => {
        // Fold the new target through every *other* alias. The row being edited
        // must not resolve its own old mapping: changing `job -> work` to `work`
        // should retarget the row, not round-trip back through itself.
        const otherAliases = aliases.filter(item => item.alias !== entry.alias);
        const topic = canonicalTopicLabel(
            normalizeTopicLabel(editTopicInput),
            buildTopicAliasMap(otherAliases),
        );

        if (!topic) return setError('Type a valid canonical topic.');
        if (topic === entry.alias) return setError('An alias has to differ from its topic.');

        const next = aliases.map(item =>
            item.alias === entry.alias ? { ...item, topic } : item,
        );
        if (hasTopicAliasCycle(next)) {
            return setError('That would make two topics point at each other.');
        }

        setEditingAlias(null);
        void save(next);
    };

    return (
        <>
            <Title title="Journal" />
            <div className="settings-container">
                <div className="settings-header">
                    <p className="settings-subtitle">
                        How the journal and Mind Charts read your topics.
                    </p>
                </div>

                <div className="settings-list">
                    <div className="settings-item topic-alias-intro">
                        <div className="settings-item-content">
                            <span className="settings-item-title">Topic aliases</span>
                            <span className="settings-item-description">
                                One subject, several spellings. <code>#job</code> can
                                count as <code>#work</code> everywhere: bubbles, backlinks,
                                mood averages and mentions. The entry keeps the word you
                                actually wrote.
                            </span>
                        </div>
                    </div>

                    <div className="settings-item topic-alias-form-item">
                        <div className="topic-alias-form">
                            <label className="topic-alias-field">
                                <span className="form-label">Alias</span>
                                <div className="topic-alias-input">
                                    <Hash size={13} aria-hidden="true" />
                                    <input
                                        className="form-control"
                                        value={aliasInput}
                                        placeholder="job"
                                        spellCheck={false}
                                        autoComplete="off"
                                        onChange={event => setAliasInput(event.target.value)}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') addAlias();
                                        }}
                                    />
                                </div>
                            </label>

                            <ArrowRight className="topic-alias-arrow" size={16} aria-hidden="true" />

                            <label className="topic-alias-field">
                                <span className="form-label">Counts as</span>
                                <div className="topic-alias-input">
                                    <Hash size={13} aria-hidden="true" />
                                    <input
                                        className="form-control"
                                        value={topicInput}
                                        placeholder="work"
                                        list="journal-alias-topics"
                                        spellCheck={false}
                                        autoComplete="off"
                                        onChange={event => setTopicInput(event.target.value)}
                                        onKeyDown={event => {
                                            if (event.key === 'Enter') addAlias();
                                        }}
                                    />
                                </div>
                            </label>

                            <button
                                type="button"
                                className="btn-primary topic-alias-add"
                                disabled={saving || !settings}
                                onClick={addAlias}
                            >
                                <Plus size={14} />
                                Add
                            </button>
                        </div>

                        <datalist id="journal-alias-topics">
                            {topics.map(topic => (
                                <option key={topic} value={topic} />
                            ))}
                        </datalist>

                        {error && <p className="topic-alias-error" role="alert">{error}</p>}
                    </div>

                    <div className="settings-item topic-alias-list-item">
                        <div className="settings-item-content">
                            <span className="settings-item-title">
                                Active aliases
                                <span className="topic-alias-count">{aliases.length}</span>
                            </span>
                        </div>

                        {aliases.length === 0 ? (
                            <p className="settings-item-description">
                                None yet. Tags that are spelled differently are separate
                                bubbles until you join them here.
                            </p>
                        ) : (
                            <ul className="topic-alias-list">
                                {aliases.map(entry => (
                                    <li key={entry.alias} className="topic-alias-row">
                                        <span className="topic-alias-tag">#{entry.alias}</span>
                                        <ArrowRight size={13} aria-hidden="true" />
                                        {editingAlias === entry.alias ? (
                                            <>
                                                <div className="topic-alias-input topic-alias-input--inline">
                                                    <Hash size={13} aria-hidden="true" />
                                                    <input
                                                        className="form-control"
                                                        value={editTopicInput}
                                                        placeholder="work"
                                                        list="journal-alias-topics"
                                                        spellCheck={false}
                                                        autoComplete="off"
                                                        disabled={saving}
                                                        autoFocus
                                                        onChange={event => setEditTopicInput(event.target.value)}
                                                        onKeyDown={event => {
                                                            if (event.key === 'Enter') updateAlias(entry);
                                                            if (event.key === 'Escape') setEditingAlias(null);
                                                        }}
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    className="domain-icon-btn topic-alias-inline-btn"
                                                    aria-label={`Save alias ${entry.alias}`}
                                                    data-tip="Save alias"
                                                    disabled={saving}
                                                    onClick={() => updateAlias(entry)}
                                                >
                                                    <Check size={13} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="domain-icon-btn topic-alias-inline-btn"
                                                    aria-label="Cancel edit"
                                                    data-tip="Cancel"
                                                    disabled={saving}
                                                    onClick={() => setEditingAlias(null)}
                                                >
                                                    <X size={13} />
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <span className="topic-alias-tag topic-alias-tag--target">
                                                    #{entry.topic}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="domain-icon-btn topic-alias-inline-btn"
                                                    aria-label={`Edit alias ${entry.alias}`}
                                                    data-tip="Edit target"
                                                    disabled={saving}
                                                    onClick={() => {
                                                        setEditingAlias(entry.alias);
                                                        setEditTopicInput(entry.topic);
                                                        setError(null);
                                                    }}
                                                >
                                                    <Pencil size={13} />
                                                </button>
                                            </>
                                        )}
                                        <button
                                            type="button"
                                            className="domain-icon-btn domain-icon-btn--danger topic-alias-remove"
                                            aria-label={`Remove alias ${entry.alias}`}
                                            data-tip="Remove alias"
                                            disabled={saving}
                                            onClick={() => {
                                                setEditingAlias(null);
                                                void save(aliases.filter(item => item.alias !== entry.alias));
                                            }}
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
};

export default JournalSettingsPage;
