import type { NoteFeedback as NoteResult } from '../audio/analysis';

const ISSUE_LABEL = {
  flat: 'Flat',
  sharp: 'Sharp',
  early: 'Early',
  late: 'Late',
  unstable: 'Pitch movement',
  missing: 'Note missed',
  short: 'Hold longer',
  good: 'On target',
  insufficient: 'Unclear audio',
} as const;

export function NoteFeedback({ notes }: { notes: readonly NoteResult[] }) {
  return (
    <details className="note-review">
      <summary>Review each note</summary>
      <ol className="note-review-list">
        {notes.map((note) => {
          const issue = note.finding;
          const clear = !issue && note.coverage >= 0.55;
          const label = issue ? ISSUE_LABEL[issue.kind] : clear ? 'No correction flagged' : 'Unclear audio';
          return (
            <li key={note.index}>
              <div className="note-review-row">
                <strong>{note.swara}</strong>
                <span className="note-review-time">{note.start.toFixed(1)}–{note.end.toFixed(1)} s</span>
                <span className="note-review-label" data-issue={Boolean(issue)}>{label}</span>
              </div>
              {issue && <p>{issue.message}</p>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
