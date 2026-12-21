/**
 * An idea: a 3D model to show possible customers, with no client. The model step without approval (nothing is
 * built yet), and what is done with an idea: send it as a link, open a job from it when a customer wants it, rename,
 * copy or delete it.
 */
import { Suspense, lazy, useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from '../lib/api.ts';
import { forgetJob } from '../lib/modelRuns.ts';
import { whatsappLink } from '../core/phone.ts';
import { Icon } from './Icon.tsx';
import type { IconName } from './Icon.tsx';
import { Sheet } from './Sheet.tsx';
import { toast } from './Toast.tsx';
import { JobForm } from './JobForm.tsx';
import type { JobCtx } from './JobSteps.tsx';

const ModelSection = lazy(() => import('./ModelSection.tsx'));

type SheetKind = 'details' | 'share' | 'job' | null;

export function IdeaScreen({ ctx }: { ctx: JobCtx }) {
  const { job, settings } = ctx;
  const [sheet, setSheet] = useState<SheetKind>(null);
  const close = () => setSheet(null);

  return (
    <article>
      <a href="#/ideas" className="-ms-1 inline-flex min-h-11 items-center gap-0.5 px-1 font-medium text-accent">
        <Icon name="back" size={20} />
        רעיונות
      </a>
      <header className="mt-1 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[0.85rem] text-muted">רעיון, בלי לקוח</p>
          <h1 className="text-[1.5rem] font-bold leading-snug">{job.title}</h1>
        </div>
        <button
          type="button"
          onClick={() => setSheet('details')}
          aria-label="פרטי הרעיון"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-line-strong bg-card"
        >
          <Icon name="pencil" size={18} />
        </button>
      </header>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setSheet('share')} className="btn-secondary min-h-12 px-2">
          <Icon name="share" size={18} />
          {job.share_token ? 'הקישור ללקוח' : 'שלח ללקוח'}
        </button>
        <button type="button" onClick={() => setSheet('job')} className="btn-secondary min-h-12 px-2">
          <Icon name="jobs" size={18} />
          פתח ממנו עבודה
        </button>
      </div>

      <div className="mt-4">
        <Suspense fallback={<p className="text-muted">טוען את השרטוט...</p>}>
          <ModelSection
            job={job}
            businessName={settings.business_name}
            onApproved={null}
            onModelChange={(m) => ctx.setJob((j) => ({ ...j, model_versions: m.versions, model_latest_id: m.latestId }))}
          />
        </Suspense>
      </div>

      <Sheet open={sheet === 'details'} onClose={close} title="פרטי הרעיון">
        {sheet === 'details' && <IdeaDetails ctx={ctx} onDone={close} />}
      </Sheet>
      <Sheet open={sheet === 'share'} onClose={close} title="שליחה ללקוח">
        {sheet === 'share' && <ShareIdea ctx={ctx} />}
      </Sheet>
      <Sheet open={sheet === 'job'} onClose={close} title="עבודה מהרעיון">
        {sheet === 'job' && (
          <div className="space-y-4">
            <p className="text-[0.9rem] text-muted">נפתחת עבודה חדשה עם ההדמיה, ופרטי הלקוח שכותבים כאן. הרעיון נשאר, להראות לאחרים.</p>
            <JobForm
              initial={{ title: job.title, kind: job.kind, client_name: '', client_phone: '', site_address: '', description: job.description ?? '' }}
              submitLabel="פתח עבודה"
              onSubmit={async (draft) => {
                const { id } = await api.copyJob(job.id, { as: 'job', title: draft.title });
                await api.updateJob(id, draft);
                toast('נפתחה עבודה מהרעיון');
                window.location.hash = `#/jobs/${id}`;
              }}
            />
          </div>
        )}
      </Sheet>
    </article>
  );
}

/** Name and note, a copy, or deleting the idea */
function IdeaDetails({ ctx, onDone }: { ctx: JobCtx; onDone: () => void }) {
  const { job } = ctx;
  const [title, setTitle] = useState(job.title);
  const [description, setDescription] = useState(job.description ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return toast('צריך שם לרעיון');
    setBusy(true);
    try {
      const row = await api.updateJob(job.id, { title: title.trim(), kind: job.kind, description });
      ctx.applyJob(row);
      toast('נשמר');
      onDone();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <label className="block">
          <span className="mb-1 block font-semibold">שם</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        </label>
        <label className="block">
          <span className="mb-1 block font-semibold">הערה (לא חובה)</span>
          <textarea className="field min-h-24" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="מה הרעיון, למי הוא מתאים" />
        </label>
        <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
          שמור
        </button>
      </form>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const { id } = await api.copyJob(job.id);
            toast('נוצר עותק של הרעיון');
            window.location.hash = `#/jobs/${id}/model`;
          } catch (err) {
            toast(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
        className="btn-secondary min-h-12 w-full disabled:opacity-50"
      >
        <Icon name="copy" size={20} />
        שכפל רעיון
      </button>
      <button
        type="button"
        onClick={async () => {
          if (!confirmDelete) return setConfirmDelete(true);
          try {
            await api.deleteJob(job.id);
            forgetJob(job.id);
            toast('הרעיון נמחק');
            window.location.hash = '#/ideas';
          } catch (err) {
            toast(errorMessage(err));
          }
        }}
        className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-md border font-semibold ${
          confirmDelete ? 'border-danger bg-danger text-white' : 'border-line bg-card text-danger'
        }`}
      >
        <Icon name="trash" size={20} />
        {confirmDelete ? 'לחץ שוב: הרעיון וההדמיה יימחקו' : 'מחק רעיון'}
      </button>
    </div>
  );
}

/** The link to the idea's 3D model: make it, send it, or stop it */
function ShareIdea({ ctx }: { ctx: JobCtx }) {
  const { job, settings } = ctx;
  const [busy, setBusy] = useState(false);
  const token = job.share_token ?? null;
  const url = token ? `${window.location.origin}/m/${token}` : '';
  const message = `${job.title}: הדמיה בתלת־ממד מ${settings.business_name}\n${url}`;

  const make = async () => {
    setBusy(true);
    try {
      const { token: made } = await api.shareIdea(job.id);
      ctx.setJob((j) => ({ ...j, share_token: made }));
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    try {
      await api.stopSharing(job.id);
      ctx.setJob((j) => ({ ...j, share_token: null }));
      toast('הקישור הופסק. מי שיפתח אותו יראה שהוא לא פעיל.');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast('הקישור הועתק');
    } catch {
      toast('לא הצלחתי להעתיק. מסמנים את הקישור ומעתיקים.');
    }
  };

  if (!job.model_versions) return <p className="text-muted">קודם בונים את ההדמיה. הקישור מראה אותה.</p>;
  if (!token) {
    return (
      <div className="space-y-4">
        <p className="text-[0.95rem]">קישור שפותח את ההדמיה בתלת־ממד, עם שם העסק והטלפון. בלי מחירים ובלי רשימת חיתוך.</p>
        <p className="text-[0.85rem] text-muted">מי שיש לו את הקישור יכול לראות את ההדמיה. אפשר להפסיק אותו מתי שרוצים.</p>
        <button type="button" onClick={() => void make()} disabled={busy} className="btn-primary w-full disabled:opacity-60">
          <Icon name="link" size={20} />
          {busy ? 'יוצר...' : 'צור קישור'}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <input className="field tnum text-[0.85rem]" dir="ltr" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="הקישור" />
      <a href={whatsappLink(null, message)} target="_blank" rel="noreferrer" className="btn-primary w-full">
        <Icon name="whatsapp" size={20} />
        שלח בוואטסאפ
      </a>
      <div className="grid grid-cols-2 gap-2">
        <ShareButton icon="copy" label="העתק קישור" onClick={() => void copy()} />
        {typeof navigator.share === 'function' ? (
          <ShareButton icon="share" label="שתף..." onClick={() => void navigator.share({ title: job.title, text: message }).catch(() => undefined)} />
        ) : (
          <a href={url} target="_blank" rel="noreferrer" className="btn-secondary min-h-12">
            <Icon name="eye" size={18} />
            לראות כמו הלקוח
          </a>
        )}
      </div>
      <p className="text-[0.85rem] text-muted">הלקוח תמיד רואה את הגרסה האחרונה של ההדמיה.</p>
      <button type="button" onClick={() => void stop()} disabled={busy} className="min-h-11 w-full text-[0.9rem] font-semibold text-danger underline underline-offset-4">
        הפסק לשתף
      </button>
    </div>
  );
}

function ShareButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="btn-secondary min-h-12">
      <Icon name={icon} size={18} />
      {label}
    </button>
  );
}
