import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, BookMarked, Check, Search, Star, X } from 'lucide-react';
import Title from '../Components/Title';
import { getUserBooks, updateBook } from '../services/bookService';
import type { Book } from '../services/bookService';
import { queryKeys } from '../utils/queryKeys';
import { useBootHold } from '../services/bootScreen';
import { Link } from 'react-router-dom';
import { useNotice } from '../Components/Feedback/useNotice';

/**
 * The resume editor for one book.
 *
 * Keyed on the book id by the parent, so switching books remounts it and the
 * fields re-initialise from the new book's stored values. That is why there is
 * no effect copying props into state: a remount is the reset, and it cannot
 * leave the editor showing one book's text under another book's title.
 */
interface ResumeEditorProps {
    book: Book;
}

const ResumeEditor: React.FC<ResumeEditorProps> = ({ book }) => {
    const queryClient = useQueryClient();
    const { notify } = useNotice();
    const [author, setAuthor] = useState(book.author ?? '');
    const [summary, setSummary] = useState(book.summary ?? '');
    const [takeaways, setTakeaways] = useState((book.takeaways ?? []).join('\n'));
    const [rating, setRating] = useState<number | null>(book.rating ?? null);
    const [saving, setSaving] = useState(false);
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const dirtyRef = useRef(false);
    const revisionRef = useRef(0);
    const mountedRef = useRef(true);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const saveRef = useRef<() => Promise<void>>(async () => {});
    const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

    const mark = <T,>(setter: (value: T) => void) => (value: T) => {
        revisionRef.current += 1;
        dirtyRef.current = true;
        setter(value);
        setDirty(true);
        setSavedAt(null);
        setSaveError(null);
    };

    const save = async () => {
        if (!book.id || !dirtyRef.current) return;
        const revision = revisionRef.current;
        const updates = {
            author: author.trim() || null,
            summary,
            takeaways: takeaways
                .split('\n')
                .map(line => line.trim())
                .filter(Boolean),
            rating,
        };
        if (mountedRef.current) {
            setSaving(true);
            setSaveError(null);
        }
        try {
            const write = saveQueueRef.current
                .catch(() => undefined)
                .then(async () => {
                    const updated = await updateBook(book.id!, updates);
                    queryClient.setQueryData<Book[]>(queryKeys.books, current =>
                        current?.map(entry => entry.id === book.id ? { ...entry, ...updated } : entry),
                    );
                    if (revision === revisionRef.current) {
                        dirtyRef.current = false;
                        if (mountedRef.current) {
                            setDirty(false);
                            setSavedAt(new Date().toLocaleTimeString());
                        }
                    }
                });
            saveQueueRef.current = write;
            await write;
        } catch (error) {
            if (mountedRef.current) {
                setSaveError(error instanceof Error ? error.message : 'Unknown error');
            }
            notify('error', `Could not save book notes: ${error instanceof Error ? error.message : 'unknown error'}`);
        } finally {
            if (mountedRef.current) setSaving(false);
        }
    };

    useEffect(() => {
        saveRef.current = save;
    });

    useEffect(() => {
        if (!dirty) return;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            void saveRef.current();
        }, 800);
        return () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        };
    }, [author, summary, takeaways, rating, dirty]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            if (dirtyRef.current) void saveRef.current();
        };
    }, []);

    return (
        <div className="books-scroll-area reading-editor-scroll">
            <header className="reading-editor-head">
                <div className="reading-editor-title">
                    <h3>{book.title}</h3>
                    <p>
                        {book.completed_at
                            ? `Finished ${book.completed_at.slice(0, 10)}`
                            : 'Finished'}
                    </p>
                </div>
                <div className="reading-rating" role="group" aria-label="Rating">
                    {[1, 2, 3, 4, 5].map(value => (
                        <button
                            key={value}
                            type="button"
                            className={`reading-star${(rating ?? 0) >= value ? ' reading-star--on' : ''}`}
                            onClick={() => mark(setRating)(rating === value ? null : value)}
                            aria-label={`${value} of 5`}
                            aria-pressed={(rating ?? 0) >= value}
                        >
                            <Star size={16} aria-hidden="true" />
                        </button>
                    ))}
                </div>
            </header>

            <div className="scored-input-wrap">
                <input
                    id="reading-author"
                    className="scored-input"
                    value={author}
                    onChange={event => mark(setAuthor)(event.target.value)}
                    placeholder=" "
                />
                <label className="scored-input-label" htmlFor="reading-author">Author</label>
            </div>

            <div className="scored-input-wrap">
                <textarea
                    id="reading-summary"
                    className="scored-input reading-summary"
                    value={summary}
                    onChange={event => mark(setSummary)(event.target.value)}
                    placeholder=" "
                />
                <label className="scored-input-label" htmlFor="reading-summary">
                    Resume, in your own words
                </label>
            </div>

            <div className="scored-input-wrap">
                <textarea
                    id="reading-takeaways"
                    className="scored-input reading-takeaways"
                    value={takeaways}
                    onChange={event => mark(setTakeaways)(event.target.value)}
                    placeholder=" "
                />
                <label className="scored-input-label" htmlFor="reading-takeaways">
                    Takeaways &mdash; one per line
                </label>
            </div>

            <footer className="reading-editor-foot">
                <span className="reading-saved">
                    {saving ? 'Saving…' : saveError ? 'Save failed' : dirty ? 'Saving changes…' : savedAt ? `Saved at ${savedAt}` : 'Changes save automatically'}
                </span>
                {saveError && (
                    <button type="button" className="btn-action" onClick={() => void save()}>
                        Retry
                    </button>
                )}
            </footer>
        </div>
    );
};

/**
 * Reading resumes.
 *
 * Finished books on the left, the selected one's resume on the right. The resume
 * is the user's own words, not a blurb: summary is prose, takeaways is a list of
 * lessons. Neither is exported -- books are for re-reading in the app.
 *
 * The page only shows completed books. A book still being read has no resume to
 * write yet, and listing it would pad the left column with rows that can only
 * produce an empty editor. The two columns borrow the Books page's card and
 * scroll-area classes, so a resume feels like the book it belongs to.
 */
const ReadingPage: React.FC = () => {
    const booksQuery = useQuery({
        queryKey: queryKeys.books,
        queryFn: getUserBooks,
        staleTime: 30_000,
    });
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    useBootHold(booksQuery.isLoading);

    const completed = useMemo(
        () => (booksQuery.data ?? [])
            .filter(book => book.status === 'completed')
            .sort((a, b) => (b.completed_at ?? b.updated_at ?? '').localeCompare(a.completed_at ?? a.updated_at ?? '')),
        [booksQuery.data],
    );

    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return completed;
        return completed.filter(book =>
            book.title.toLowerCase().includes(query)
            || (book.author ?? '').toLowerCase().includes(query),
        );
    }, [completed, search]);

    // The newest finished book is the default rather than something an effect
    // has to write into state after the first render: the selection is derived,
    // and only an explicit click pins a different one.
    const selected = completed.find(book => book.id === selectedId) ?? completed[0] ?? null;

    const select = (id: string | null) => {
        setSelectedId(id);
    };

    const switchTo = (id: string | null) => {
        select(id);
    };

    return (
        <>
            <Title title="Book Notes" />
            <div className="books-page-wrapper">
                <div className="dashboard-section books-section">
                    <div className="books-card">
                        <div className="books-top-bar">
                            <div className="flex gap-2 flex-wrap">
                                <Link
                                    to="/Books"
                                    className="btn-action"
                                >
                                    <ArrowLeft size={15} aria-hidden="true" /> Books
                                </Link>
                            </div>
                            <span className="reading-count">
                                {completed.length} finished {completed.length === 1 ? 'book' : 'books'}
                            </span>
                        </div>

                        <div className="books-two-col">
                            <div className="books-left-col">
                                <div className="books-section-header">
                                    <BookMarked size={14} aria-hidden="true" />
                                    Finished books
                                </div>

                                <div className="search-container">
                                    <div className="search-input-wrapper">
                                        <Search className="search-input-icon" />
                                        <input
                                            type="search"
                                            value={search}
                                            onChange={event => setSearch(event.target.value)}
                                            className="search-input"
                                            placeholder="Find a finished book"
                                            aria-label="Find a finished book"
                                        />
                                        {search && (
                                            <button
                                                type="button"
                                                className="search-clear-btn"
                                                onClick={() => setSearch('')}
                                                aria-label="Clear search"
                                            >
                                                <X />
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="books-scroll-area">
                                    {booksQuery.isLoading && (
                                        <p className="reading-hint">Loading books…</p>
                                    )}
                                    {!booksQuery.isLoading && filtered.length === 0 && (
                                        <p className="reading-hint">
                                            {completed.length === 0
                                                ? 'No finished books yet. Mark a book completed on the Books page and it will appear here.'
                                                : 'No finished book matches that search.'}
                                        </p>
                                    )}

                                    <div className="flex flex-col gap-2 mt-3">
                                        {filtered.map(book => (
                                            <button
                                                key={book.id}
                                                type="button"
                                                className={`book-card reading-book-card${book.id === selected?.id ? ' reading-book-card--active' : ''}`}
                                                onClick={() => {
                                                    if (book.id === selected?.id) return;
                                                    switchTo(book.id ?? null);
                                                }}
                                            >
                                                <div className="book-card-top">
                                                    <h3 className="book-title">{book.title}</h3>
                                                    {book.summary ? (
                                                        <Check size={13} className="reading-check" aria-label="Has a resume" />
                                                    ) : null}
                                                </div>
                                                <div className="book-card-details">
                                                    <span className="book-detail-label">{book.author || 'Unknown author'}</span>
                                                    {book.rating ? (
                                                        <span className="reading-book-rating" aria-label={`${book.rating} of 5`}>
                                                            <Star size={10} aria-hidden="true" /> {book.rating}
                                                        </span>
                                                    ) : null}
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            <div className="books-right-col">
                                <div className="books-section-header">
                                    <BookMarked size={14} aria-hidden="true" />
                                    Resume
                                </div>
                                {!selected ? (
                                    <div className="books-empty py-6">
                                        <BookMarked size={28} aria-hidden="true" className="books-empty-icon" />
                                        <p className="books-empty-title">No resume to write yet</p>
                                        <p className="books-empty-text">
                                            Select a finished book to write its resume.
                                        </p>
                                    </div>
                                ) : (
                                    <ResumeEditor
                                        key={selected.id ?? selected.title}
                                        book={selected}
                                    />
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};

export default ReadingPage;
