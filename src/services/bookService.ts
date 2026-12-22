import { supabase, getCurrentUserId } from './supabaseClient';
import { todayString } from '../utils/dates';

// Book types
export interface Book {
    id?: string;
    user_id: string;
    title: string;
    total_pages: number;
    current_page: number;
    progress: number;
    status: 'planned' | 'reading' | 'completed' | 'dropped';
    notes?: string | null;
    /**
     * The reading resume (migration 0049). `summary` is the user's own-words
     * write-up and `takeaways` is the list of lessons worth re-reading. Both
     * are edited on the Reading page and both stay out of the data export.
     */
    author?: string | null;
    summary?: string | null;
    takeaways?: string[] | null;
    rating?: number | null;
    started_at?: string | null;
    /**
     * Nullable, and deliberately distinct from "absent". `undefined` is dropped
     * by `JSON.stringify` before the request is built, so it means "don't touch
     * this column"; `null` means "clear it". A date column has to be clearable
     * -- a book that reached 100% and is being read again is not still finished.
     */
    completed_at?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface PaginatedResult<T> {
    data: T[];
    total: number;
    hasMore: boolean;
}

const PAGE_SIZE = 100;

/** Lightweight dashboard data; the full Books page still loads all records for
 * search, export, duplicate detection, and progress management. */
export const getReadingBooks = async (): Promise<Pick<Book, 'id' | 'title' | 'current_page' | 'status'>[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];

    const { data, error } = await supabase
        .from('books')
        .select('id,title,current_page,status')
        .eq('user_id', user.id)
        .eq('status', 'reading')
        .order('updated_at', { ascending: false });

    if (error) {
        console.error('Error fetching reading books:', error.message);
        return [];
    }
    return data ?? [];
};

export const getReadingBooksFull = async (): Promise<Book[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];

    const { data, error } = await supabase
        .from('books')
        .select('id,user_id,title,total_pages,current_page,progress,status,notes,author,summary,takeaways,rating,started_at,completed_at,created_at,updated_at')
        .eq('user_id', user.id)
        .eq('status', 'reading')
        .order('updated_at', { ascending: false });

    if (error) {
        console.error('Error fetching reading books:', error.message);
        return [];
    }
    return (data ?? []) as Book[];
};

// Fetch books with pagination
export const getUserBooksPaginated = async (page: number = 0, pageSize: number = PAGE_SIZE): Promise<PaginatedResult<Book>> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { data: [], total: 0, hasMore: false };

    // Get total count first
    const { count } = await supabase
        .from('books')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id);

    const total = count || 0;

    const from = page * pageSize;
    const to = from + pageSize - 1;

        const { data, error } = await supabase
            .from('books')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to);

    if (error) {
        console.error('Error fetching books:', error.message);
        return { data: [], total: 0, hasMore: false };
    }

    return {
        data: data as Book[],
        total,
        hasMore: from + pageSize < total,
    };
};

// Fetch all books for current user (handles > 1000 books by pagination)
export const getUserBooks = async (): Promise<Book[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];

    // First, get the total count to verify against
    const { count } = await supabase
        .from('books')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
    
    const totalInDb = count || 0;
    console.log(`📚 Total books in database for user: ${totalInDb}`);
    console.log('🔍 getUserBooks() called from:', new Error().stack?.split('\n')[2]?.trim() || 'unknown');

    const pageSize = 500; // Stay below PostgREST's 1000-row limit.
    const pageCount = Math.ceil(totalInDb / pageSize);
    const bookFields = 'id,user_id,title,total_pages,current_page,progress,status,notes,author,summary,takeaways,rating,started_at,completed_at,created_at,updated_at';
    const pages = await Promise.all(
        Array.from({ length: pageCount }, (_, page) =>
            supabase
                .from('books')
                .select(bookFields)
                .eq('user_id', userId)
                .order('created_at', { ascending: false })
                .order('id', { ascending: true })
                .range(page * pageSize, page * pageSize + pageSize - 1)
                .then(({ data, error }) => {
                    if (error) {
                        console.error(`Error fetching books page ${page}:`, error.message);
                        return [] as Book[];
                    }
                    return (data ?? []) as Book[];
                }),
        ),
    );
    const allBooks = pages.flat();

    console.log(`Total books fetched: ${allBooks.length}`);
    console.log(`✅ Returning all ${allBooks.length} books (no deduplication)`);
    
    if (totalInDb !== allBooks.length) {
        console.warn(`⚠️  MISMATCH: Database reports ${totalInDb} books but fetched ${allBooks.length} rows`);
        console.warn(`   This may indicate a pagination or RLS issue.`);
    }

    return allBooks;
};

// Delete multiple books by id (batched to avoid PostgREST .in() limit of 1000)
export const deleteMultipleBooks = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;

    const BATCH_SIZE = 100; // Safe batch size well under the 1000 limit
    const batches: string[][] = [];

    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        batches.push(ids.slice(i, i + BATCH_SIZE));
    }

    for (const batch of batches) {
        const { error } = await supabase
            .from('books')
            .delete()
            .in('id', batch);

        if (error) {
            console.error('Error deleting books batch:', error.message);
            throw error;
        }
    }
};

// Create a new book
export const createBook = async (book: Book) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('No user found');

    const { data, error } = await supabase
        .from('books')
        .insert({
            user_id: user.id,
            title: book.title,
            total_pages: book.total_pages,
            current_page: book.current_page || 0,
            progress: book.progress || 0,
            status: book.status || 'planned',
            notes: book.notes,
            started_at: book.started_at,
        })
        .select()
        .single();

    if (error) {
        console.error('Error creating book:', error.message);
        throw error;
    }
    return data;
};

// Update a book
export const updateBook = async (id: string, updates: Partial<Book>) => {
    const { data, error } = await supabase
        .from('books')
        .update({
            ...updates,
            updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();

    if (error) {
        console.error('Error updating book:', error.message);
        throw error;
    }
    return data;
};

// Delete a book
export const deleteBook = async (id: string) => {
    const { error } = await supabase
        .from('books')
        .delete()
        .eq('id', id);

    if (error) {
        console.error('Error deleting book:', error.message);
        throw error;
    }
};

// Update book progress
export const updateBookProgress = async (id: string, currentPage: number, totalPages: number) => {
    const progress = totalPages > 0 ? Math.round((currentPage / totalPages) * 100) : 0;
    const status = totalPages > 0 ? (currentPage >= totalPages ? 'completed' : 'reading') : 'planned';

    return updateBook(id, {
        current_page: currentPage,
        progress,
        status,
        /**
         * `null`, not `undefined`.
         *
         * `undefined` is dropped by `JSON.stringify` on the way to PostgREST, so
         * the key never reached the database at all and the column kept whatever
         * it had. A book that once hit 100% therefore kept its completion date
         * forever, even after being dragged back to page 12 -- and this is a
         * date column, which makes `toISOString()` the wrong call twice over:
         * it is UTC, so it is tomorrow for anyone whose evening is after 20:00
         * west of UTC. `todayString()` is the local calendar date.
         */
        completed_at: status === 'completed' ? todayString() : null,
    });
};

// Export books to CSV format (properly escapes commas and quotes in titles)
export const exportBooksToCSV = (books: Book[]): string => {
    const headers = ['title', 'total_pages', 'current_page'];
    const escapeCsvField = (field: string | number): string => {
        const str = String(field);
        // If the field contains commas, quotes, or newlines, wrap it in quotes
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };
    const rows = books.map(book => [
        escapeCsvField(book.title),
        escapeCsvField(book.total_pages),
        escapeCsvField(book.current_page)
    ].join(','));
    
    return [headers.join(','), ...rows].join('\n');
};

// Parse and import books from CSV
export const importBooksFromCSV = async (csvContent: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('No user found');

    const lines = csvContent.trim().split('\n');
    const booksToCreate: Book[] = [];

    for (let i = 1; i < lines.length; i++) { // Skip header
        const [title, totalPages, currentPage] = lines[i].split(',');
        
        if (title && title.trim()) {
            const totalPagesNum = parseInt(totalPages) || 0;
            const currentPageNum = parseInt(currentPage) || 0;
            
            booksToCreate.push({
                user_id: user.id,
                title: title.trim(),
                total_pages: totalPagesNum,
                current_page: currentPageNum,
                progress: totalPagesNum > 0 ? Math.round((currentPageNum / totalPagesNum) * 100) : 0,
                status: totalPagesNum > 0 ? (currentPageNum >= totalPagesNum ? 'completed' : 'reading') : 'planned',
            });
        }
    }

    if (booksToCreate.length === 0) return [];

    const { data, error } = await supabase
        .from('books')
        .insert(booksToCreate)
        .select();

    if (error) {
        console.error('Error importing books:', error.message);
        throw error;
    }
    return data;
};
