import { useState } from 'react';
import { BookOpen, Check, Music2, Search } from 'lucide-react';
import type { Lesson } from '../model';

interface LessonCatalogProps {
  lessons: readonly Lesson[];
  lessonId: string;
  locked: boolean;
  onSelect: (id: string) => void;
}

const PAGE_SIZE = 6;

function searchText(value: string) {
  return value.toLowerCase().replace(/[’']/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

export function LessonCatalog({ lessons, lessonId, locked, onSelect }: LessonCatalogProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const words = searchText(query).split(' ').filter(Boolean);
  const filtered = lessons.filter((lesson) => {
    const song = lesson.category === 'Song';
    if ((filter === 'exercises' && song) || (filter === 'songs' && !song)) return false;
    const searchable = searchText([lesson.title, lesson.subtitle, lesson.description, ...(lesson.aliases ?? [])].join(' '));
    const joined = searchable.replace(/ /g, '');
    return words.every((word) => searchable.includes(word)) || joined.includes(words.join(''));
  });
  const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
  const start = Math.min(page, Math.max(0, pageCount - 1)) * PAGE_SIZE;
  const current = filtered.slice(start, start + PAGE_SIZE);
  const resultName = filter === 'all' ? 'lesson' : filter === 'songs' ? 'song' : 'warm-up';

  return (
    <section className="studio-card card-padding lessons-card" id="lesson-library" aria-labelledby="lesson-heading">
      <div className="card-head catalog-head">
        <div className="card-icon-title">
          <BookOpen size={19} aria-hidden="true" />
          <h2 className="card-title" id="lesson-heading" tabIndex={-1}>Lesson library</h2>
        </div>
        <span className="catalog-total">{lessons.length} available</span>
      </div>
      <div className="catalog-controls" role="search" aria-label="Lesson library">
        <label className="catalog-search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Search lessons</span>
          <input
            type="search"
            autoComplete="off"
            placeholder="Search lessons"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setPage(0); }}
          />
        </label>
        <label className="catalog-filter">
          <span className="sr-only">Filter lessons</span>
          <select
            value={filter}
            onChange={(event) => { setFilter(event.target.value); setPage(0); }}
          >
            <option value="all">All lessons</option>
            <option value="songs">Songs</option>
            <option value="exercises">Warm-ups</option>
          </select>
        </label>
      </div>
      <p className="catalog-results" role="status" aria-atomic="true">
        {filtered.length === 0 ? 'No lessons match your search.' : filtered.length === 1
          ? `1 ${resultName} found`
          : `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length} ${resultName}s`}
      </p>
      {current.length > 0 && (
        <ul className="lesson-list">
          {current.map((lesson) => {
            const selected = lesson.id === lessonId;
            return (
              <li key={lesson.id}>
                <button
                  type="button"
                  className="lesson-option"
                  aria-pressed={selected}
                  disabled={locked}
                  onClick={() => onSelect(lesson.id)}
                >
                  <span className="lesson-icon"><Music2 size={17} aria-hidden="true" /></span>
                  <span className="lesson-text"><strong>{lesson.title}</strong><small>{lesson.subtitle}</small></span>
                  {selected && <Check size={16} className="lesson-selected" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {pageCount > 1 && (
        <nav className="catalog-pagination" aria-label="Lesson result pages">
          <button type="button" className="studio-button ghost" disabled={start === 0} onClick={() => setPage(Math.floor(start / PAGE_SIZE) - 1)}>Previous page</button>
          <button type="button" className="studio-button ghost" disabled={start + PAGE_SIZE >= filtered.length} onClick={() => setPage(Math.floor(start / PAGE_SIZE) + 1)}>Next page</button>
        </nav>
      )}
    </section>
  );
}
