import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import type {
    SuggestionKeyDownProps,
    SuggestionProps,
} from '@tiptap/suggestion';
import { filterTopicSuggestions } from './topicSuggestions';

/**
 * The `#` autocomplete.
 *
 * Hashtags are the explicit anchor the whole topic system is built on, and the
 * one place it was still easy to get wrong was remembering the exact spelling
 * used last month. This offers the topics already in the journal, ranked by how
 * often they were used, without changing what a topic is: choosing a row types
 * a normal `#tag` into the prose, exactly as if it had been written by hand.
 *
 * Deliberately not enabled for every editor. An ordinary note that happens to
 * use `#` for something else should not grow a topic popup, so the extension is
 * only installed when the caller supplies a topic source.
 */
export interface TopicAutocompleteOptions {
    /** The topics to offer, in the caller's preferred order. */
    getTopics: () => readonly string[];
}

const MENU_CLASS = 'topic-suggest';

/**
 * A key of its own.
 *
 * `@tiptap/suggestion` defaults every plugin it creates to the same
 * `'suggestion'` key, and the editor already installs the `/` menu. Two plugins
 * sharing one key share one state slot in ProseMirror, so the second would
 * overwrite the first's state -- the slash menu would stop opening, or the
 * topic popup would read the slash menu's range.
 */
const TOPIC_SUGGESTION_KEY = new PluginKey('journalTopicAutocomplete');

/** The prefix characters after which a `#` starts a tag, not a URL or code. */
const ALLOWED_PREFIXES = [' ', '(', '[', '{', '"', "'", '“', '‘', ',', '.', ';', ':', '!', '?'];

export const TopicAutocompleteExtension = Extension.create<TopicAutocompleteOptions>({
    name: 'journalTopicAutocomplete',

    addOptions() {
        return { getTopics: () => [] };
    },

    addProseMirrorPlugins() {
        const options = this.options;

        return [
            Suggestion<string>({
                editor: this.editor,
                pluginKey: TOPIC_SUGGESTION_KEY,
                char: '#',
                allowSpaces: false,
                allowedPrefixes: ALLOWED_PREFIXES,
                // Nothing to offer is the same as nothing to suggest. Without
                // this the plugin would still mark the typed `#` and open an
                // empty popup in a page with no topics yet.
                //
                // Code is not prose. In a fenced block or an inline span the
                // `#` is syntax (`#include`, a Markdown heading), so offering
                // journal topics there would fight the code the writer is
                // typing.
                allow: ({ editor }) =>
                    options.getTopics().length > 0
                    && !editor.isActive('codeBlock')
                    && !editor.isActive('code'),
                items: ({ query }) => filterTopicSuggestions(options.getTopics(), query),
                command: ({ editor, range, props }) => {
                    // Replace the whole `#query` run, then leave a trailing space
                    // so the next word is not glued to the tag.
                    editor
                        .chain()
                        .focus()
                        .insertContentAt(range, `#${props} `)
                        .run();
                },
                render: () => {
                    let element: HTMLDivElement | null = null;
                    let unmount: (() => void) | null = null;
                    let props: SuggestionProps<string> | null = null;
                    let selected = 0;

                    const draw = () => {
                        if (!element || !props) return;
                        const items = props.items;

                        element.replaceChildren();
                        if (items.length === 0) {
                            element.hidden = true;
                            return;
                        }

                        element.hidden = false;
                        selected = Math.min(Math.max(0, selected), items.length - 1);

                        const heading = document.createElement('div');
                        heading.className = `${MENU_CLASS}__heading`;
                        heading.textContent = 'Topics';
                        element.append(heading);

                        items.forEach((item, index) => {
                            const row = document.createElement('button');
                            row.type = 'button';
                            row.className = `${MENU_CLASS}__item`
                                + (index === selected ? ` ${MENU_CLASS}__item--active` : '');
                            row.setAttribute('role', 'option');
                            row.setAttribute('aria-selected', String(index === selected));

                            const hash = document.createElement('span');
                            hash.className = `${MENU_CLASS}__hash`;
                            hash.textContent = '#';

                            const name = document.createElement('span');
                            name.className = `${MENU_CLASS}__name`;
                            name.textContent = item;

                            row.append(hash, name);
                            // mousedown, not click: the editor must keep its
                            // selection until the command has replaced it.
                            row.addEventListener('mousedown', event => {
                                event.preventDefault();
                                props?.command(item);
                            });
                            element!.append(row);
                        });
                    };

                    return {
                        onStart: next => {
                            props = next;
                            selected = 0;
                            element = document.createElement('div');
                            element.className = MENU_CLASS;
                            element.setAttribute('role', 'listbox');
                            element.setAttribute('aria-label', 'Journal topics');
                            unmount = next.mount(element);
                            draw();
                        },
                        onUpdate: next => {
                            props = next;
                            selected = 0;
                            draw();
                        },
                        onKeyDown: ({ event }: SuggestionKeyDownProps) => {
                            if (!props || props.items.length === 0) return false;

                            if (event.key === 'ArrowDown') {
                                selected = (selected + 1) % props.items.length;
                                draw();
                                return true;
                            }
                            if (event.key === 'ArrowUp') {
                                selected = (selected + props.items.length - 1) % props.items.length;
                                draw();
                                return true;
                            }
                            if (event.key === 'Enter' || event.key === 'Tab') {
                                props.command(props.items[selected]);
                                return true;
                            }
                            if (event.key === 'Escape') {
                                unmount?.();
                                return true;
                            }
                            return false;
                        },
                        onExit: () => {
                            unmount?.();
                            unmount = null;
                            element = null;
                            props = null;
                        },
                    };
                },
            }),
        ];
    },
});
