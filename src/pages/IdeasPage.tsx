import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from '../lib/api.ts';
import type { Job } from '../core/types.ts';
import { fmtDate } from '../lib/format.ts';
import { Icon } from '../components/Icon.tsx';
import { PageHeader } from '../components/ui.tsx';
import { toast } from '../components/Toast.tsx';

/** Opens a new idea on its model, ready to build */
export async function openNewIdea(title?: string): Promise<void> {
  try {
    const idea = await api.createIdea(title?.trim() || undefined);
    window.location.hash = `#/jobs/${idea.id}/model`;
  } catch (e) {
    toast(errorMessage(e));
  }
}

/**
 * Ideas: 3D models to show possible customers, with no client's details. They live apart from the jobs (no phase,
 * no day, no calendar, no money); a customer who wants one gets a job made from it.
 */
export function IdeasPage() {
  const [ideas, setIdeas] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .ideas()
      .then(setIdeas)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await openNewIdea(title);
    setBusy(false);
  };

  return (
    <div>
      <a href="#/jobs" className="-ms-1 inline-flex min-h-11 items-center gap-0.5 px-1 font-medium text-accent">
        <Icon name="back" size={20} />
        עבודות
      </a>
      <PageHeader title="רעיונות">
        <p className="mt-0.5 text-[0.95rem] text-muted">הדמיות להראות ללקוחות, בלי פרטים של לקוח. לא נכנסות לעבודות וליומן.</p>
      </PageHeader>

      <form onSubmit={(e) => void create(e)} className="plate space-y-3 rounded-md p-3.5">
        <label htmlFor="idea-title" className="block font-semibold">
          רעיון חדש
        </label>
        <input
          id="idea-title"
          className="field"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="על מה? למשל: פרגולה לחצר (לא חובה)"
          maxLength={120}
        />
        <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
          <Icon name="cube" size={20} />
          {busy ? 'פותח...' : 'פתח ובנה הדמיה'}
        </button>
      </form>

      {error && (
        <p className="mt-4 rounded-md border border-danger bg-danger-soft p-3 text-danger" role="alert">
          {error}
        </p>
      )}
      {ideas === null && !error && <p className="mt-6 text-muted">טוען...</p>}
      {ideas !== null && ideas.length === 0 && (
        <p className="mt-6 px-1 text-muted">עוד אין רעיונות. רעיון נבנה כמו הדמיה של עבודה: לפי מידות, מתוכנית, או בעזרת AI.</p>
      )}
      {ideas !== null && ideas.length > 0 && (
        <ul className="plate mt-6 divide-y divide-line rounded-md" aria-label="הרעיונות">
          {ideas.map((idea) => (
            <li key={idea.id}>
              <a href={`#/jobs/${idea.id}/model`} className="flex min-h-16 items-center gap-3 px-3.5 py-2.5 active:bg-sunken">
                <Icon name="cube" size={22} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-snug">{idea.title}</span>
                  <span className="block truncate text-[0.85rem] text-muted">
                    {[idea.model_versions ? `עודכן ${fmtDate(idea.updated_at)}` : 'עוד אין הדמיה', idea.share_token ? 'נשלח בקישור' : ''].filter(Boolean).join(', ')}
                  </span>
                </span>
                <Icon name="forward" size={18} className="shrink-0 text-faint" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
