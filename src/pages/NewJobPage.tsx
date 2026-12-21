import { api } from '../lib/api.ts';
import { JobForm } from '../components/JobForm.tsx';
import { PageHeader } from '../components/ui.tsx';
import { toast } from '../components/Toast.tsx';
import { Icon } from '../components/Icon.tsx';
import { openNewIdea } from './IdeasPage.tsx';

/** ＋ in the bottom bar: a new request from a client (who, where, what), then straight into the job. */
export function NewJobPage() {
  return (
    <div>
      <PageHeader title="פנייה חדשה">
        <p className="mt-0.5 text-[0.95rem] text-muted">מספיק שם ומה צריך. את השאר משלימים בהמשך.</p>
      </PageHeader>
      <button
        type="button"
        onClick={() => void openNewIdea()}
        className="plate mb-5 flex min-h-14 w-full items-center gap-3 rounded-md px-3.5 py-2 text-start active:bg-sunken"
      >
        <Icon name="cube" size={22} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">רק להראות רעיון?</span>
          <span className="block text-[0.85rem] text-muted">הדמיה בלי לקוח. לא נכנסת לעבודות, ואפשר להפוך אותה לעבודה אחר כך.</span>
        </span>
        <Icon name="forward" size={18} className="shrink-0 text-faint" />
      </button>
      <JobForm
        submitLabel="שמור ופתח את העבודה"
        offerTemplates
        onSubmit={async (draft) => {
          const job = await api.createJob(draft);
          toast('הפנייה נשמרה');
          window.location.hash = `#/jobs/${job.id}`;
        }}
      />
    </div>
  );
}
