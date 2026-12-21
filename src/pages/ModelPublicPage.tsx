import { Suspense, lazy, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import type { PublicModel } from '../lib/api.ts';
import { whatsappLink } from '../core/phone.ts';
import { Icon } from '../components/Icon.tsx';

const ClientModel = lazy(() => import('../components/ClientModel.tsx'));

/**
 * The page a shared idea's link opens (/m/<token>, no login): the business, the idea's name and its 3D model, and a
 * way to get in touch. No prices.
 */
export function ModelPublicPage({ token }: { token: string }) {
  const [data, setData] = useState<PublicModel | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading');

  useEffect(() => {
    api
      .publicModel(token)
      .then((m) => {
        setData(m);
        setState('ok');
        document.title = m.business.name ? `${m.title} – ${m.business.name}` : m.title;
      })
      .catch(() => setState('missing'));
  }, [token]);

  const business = data?.business;

  return (
    <div className="min-h-dvh bg-page">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-3">
            <img src="/icons/icon-192.png" alt="" className="h-12 w-12 rounded-md" />
            <span className="text-[1.35rem] font-bold leading-tight">{business?.name ?? ''}</span>
          </div>
          {business?.phone && (
            <a href={`tel:${business.phone}`} className="tnum text-muted" dir="ltr">
              {business.phone}
            </a>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-5 py-6">
        {state === 'loading' && <p className="text-muted">טוען את ההדמיה...</p>}
        {state === 'missing' && <p className="plate rounded-md p-4">הקישור כבר לא פעיל, או שלא הועתק עד הסוף. אפשר לבקש קישור חדש.</p>}

        {state === 'ok' && data && (
          <>
            <h1 className="text-[1.75rem] font-bold leading-tight">{data.title}</h1>
            {data.description?.trim() && <p className="mt-2 whitespace-pre-line text-[1.05rem]">{data.description.trim()}</p>}
            {data.model != null ? (
              <Suspense fallback={<p className="mt-6 text-muted">טוען את ההדמיה...</p>}>
                <ClientModel layout={data.model} />
              </Suspense>
            ) : (
              <p className="mt-6 text-muted">ההדמיה עוד בהכנה.</p>
            )}
            <p className="mt-4 text-[0.9rem] text-muted">הדמיה להמחשה. המידות והחומרים נקבעים סופית אחרי מדידה במקום.</p>

            {business?.phone && (
              <section className="plate mt-8 rounded-md p-5" aria-labelledby="contact-title">
                <h2 id="contact-title" className="text-lg font-semibold">
                  רוצים לשמוע עוד?
                </h2>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <a
                    href={whatsappLink(business.phone, `היי, ראיתי את ההדמיה "${data.title}" ואשמח לשמוע עוד`)}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-primary"
                  >
                    <Icon name="whatsapp" size={20} />
                    וואטסאפ
                  </a>
                  <a href={`tel:${business.phone}`} className="btn-secondary">
                    <Icon name="phone" size={20} />
                    התקשרו
                  </a>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
