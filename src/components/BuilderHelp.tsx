/**
 * "איך עושים?" in the builder: every action as a short list of taps, named by what Yaal wants to do. Kept in step
 * with the builder's own labels (the buttons named here are the ones on screen). Opened on the action the builder
 * is in, when there is one.
 */
import { useState } from 'react';
import { Icon } from './Icon.tsx';

export type HelpTopic = 'add' | 'piece' | 'size' | 'segment' | 'delete' | 'move' | 'turn' | 'snap' | 'center' | 'views' | 'plan' | 'save';

const TOPICS: { key: HelpTopic; title: string; steps: string[] }[] = [
  {
    key: 'add',
    title: 'להוסיף חלק',
    steps: [
      'בוחרים פרופיל בכפתור הפרופיל (מתחת לשרטוט). כל חלק חדש יהיה ממנו.',
      'נוגעים בנקודה אחת ברשת, ואז בנקודה השנייה. החלק נמתח ביניהן.',
      'כדי להמשיך מאותה נקודה: נוגעים בנקודה הבאה. כדי לסיים: נוגעים שוב באותה נקודה.',
      'מדרגות, משטח, מעקה, שער, פח או קיר: "בלוק", בוחרים, ונוגעים בשתי נקודות.',
    ],
  },
  {
    key: 'piece',
    title: 'לשנות פרופיל או מידה של חלק',
    steps: ['נוגעים בחלק עצמו בשרטוט.', 'בדף שנפתח בוחרים פרופיל, או כותבים מידה אחרת (שדה לכל מספר).', 'השינוי נכנס מיד. סוגרים את הדף.'],
  },
  {
    key: 'size',
    title: 'לתקן מרחק בין קווים',
    steps: [
      'המספרים על קווי המידות (למטה ומשמאל) הם המרחקים בין קווי הרשת, במ״מ.',
      'נוגעים במספר, כותבים את המידה הנכונה ולוחצים "עדכן".',
      'כל מה שמעבר לקו זז איתו, והחלקים מתארכים או מתקצרים בהתאם.',
    ],
  },
  {
    key: 'segment',
    title: 'למחוק מקטע (לקצר)',
    steps: [
      'נוגעים במספר של המקטע על קו המידות.',
      'לוחצים "מחק את המקטע". שני הקווים שלו הופכים לקו אחד, ומה שמעבר לו מתקרב.',
      'חלק שעמד רק בתוך המקטע נמחק איתו. טעות? החץ ↶ מבטל.',
      'להוסיף מקטע בסוף: "רשת" ואז +.',
    ],
  },
  {
    key: 'delete',
    title: 'למחוק חלק',
    steps: ['נוגעים בחלק, ובתחתית הדף לוחצים "מחק חלק".', 'או: לוחצים "ציור" ומקשקשים על החלק הלוך ושוב.', 'החץ ↶ מחזיר את מה שנמחק.'],
  },
  {
    key: 'move',
    title: 'להזיז חלק',
    steps: [
      'נוגעים בחלק ולוחצים "הזזה וסיבוב". החלק נצבע בכתום.',
      'גוררים אותו באצבע: קצה שמתקרב לקו ננעל עליו.',
      'או בחצים: כל לחיצה מזיזה אותו עד הקו הבא.',
      'בסוף לוחצים "סיום".',
    ],
  },
  {
    key: 'turn',
    title: 'לסובב חלק בכל זווית',
    steps: [
      'נוגעים בחלק ולוחצים "הזזה וסיבוב".',
      'לקורה יש שני קצוות מסומנים: הנקודה המלאה היא הציר, והעיגול הוא הידית.',
      'גוררים את העיגול סביב הציר. הזווית מופיעה למעלה, ונעצרת לבד על כל 15 מעלות.',
      'או כותבים זווית מהאופק בשדה "זווית" ולוחצים "קבע". הכפתור "סובב" מסובב 90 מעלות.',
      'כדי לסובב סביב הקצה השני: נוגעים בו פעם אחת.',
    ],
  },
  {
    key: 'snap',
    title: 'להצמיד חלק לחלק אחר',
    steps: [
      'במצב "הזזה וסיבוב" לוחצים "הצמד".',
      'נוגעים בחלק שאליו להצמיד.',
      'קורה שבכיוון שלו מתארכת או מתקצרת עד אליו. כל דבר אחר זז עד שהוא נוגע בו. שום דבר לא מסתובב.',
    ],
  },
  {
    key: 'center',
    title: 'למרכז חלק בין שניים',
    steps: ['במצב "הזזה וסיבוב" לוחצים "מרכז".', 'נוגעים בחלק הראשון ואז בשני.', 'החלק עומד באמצע, באותו מרחק מכל צד.'],
  },
  {
    key: 'views',
    title: 'לראות מכיוון אחר, להגדיל',
    steps: [
      'חזית, צד, מבט על ותלת־ממד בלשוניות למעלה. "גיליון" מראה את שרטוט הייצור.',
      'החצים ‹ › ליד שם הקו עוברים בין הקווים של אותו מבט.',
      'שתי אצבעות: צביטה מגדילה, וגרירה מזיזה את השרטוט.',
    ],
  },
  {
    key: 'plan',
    title: 'לבנות מתוכנית PDF או מסקיצה',
    steps: [
      '"בלוק" ואז "מתוכנית PDF או סקיצה" (בשרטוט ריק: הכפתור מתחת לרשת).',
      'בוחרים את הקובץ: PDF של מהנדס, שרטוט מהטאבלט או צילום.',
      'אם יש כמה פריטים או דפים, כותבים בהערה איזה.',
      'הקריאה נפתחת כטיוטה: בודקים את המידות, מתקנים ושומרים.',
    ],
  },
  {
    key: 'save',
    title: 'לשמור ולעדכן את המחיר',
    steps: ['לוחצים "שמור". כל שמירה היא גרסה חדשה של ההדמיה.', 'בשלב ההדמיה לוחצים "לאשר מחדש", והחומרים במחיר מתעדכנים.'],
  },
];

export function BuilderHelp({ start }: { start?: HelpTopic | null }) {
  const [open, setOpen] = useState<HelpTopic | null>(start ?? null);
  return (
    <div className="space-y-2">
      {TOPICS.map((t) => {
        const on = open === t.key;
        return (
          <section key={t.key} className="plate rounded-md">
            <button
              type="button"
              onClick={() => setOpen(on ? null : t.key)}
              aria-expanded={on}
              className="flex min-h-12 w-full items-center gap-2 px-3 text-start font-semibold"
            >
              <span className="min-w-0 flex-1">{t.title}</span>
              {/* points along the reading direction when closed, down when open */}
              <span className={`shrink-0 text-muted transition-transform ${on ? '-rotate-90' : ''}`}>
                <Icon name="forward" size={18} />
              </span>
            </button>
            {on && (
              <ol className="space-y-1.5 px-3 pb-3 text-[0.95rem]">
                {t.steps.map((s, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mark mt-0.5 shrink-0">{i + 1}</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
