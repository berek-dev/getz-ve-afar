/**
 * Building a model by hand, finger mode (phone first): a grid of typed spacings, tap two grid points to place a
 * member or a block (stairs, platform, railing, ladder, gate), tap a piece to change it, tap a measurement to type
 * a new one. The design compiles (src/core/design.ts) to the same layout the 3D view, shop drawing, cut list and
 * price use. Loaded with the model step.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, errorMessage } from '../lib/api.ts';
import type { JobDetail, JobModel } from '../lib/api.ts';
import {
  COMMON_SIZES,
  PROFILE_LABELS,
  addBay,
  addBlock,
  addInfill,
  addMember,
  addPlate,
  allGuessed,
  blockReport,
  compileDesign,
  elementOf,
  gridLines,
  guessCount,
  guesses,
  memberCutLengths,
  newDesign,
  fitSlope,
  plateError,
  plateReport,
  readDesign,
  removeBlock,
  removeInfill,
  removeSpacing,
  removeMember,
  removePlate,
  removeWall,
  addWall,
  updateWall,
  wallBox,
  wallError,
  SIZE_FIELDS,
  setSpacing,
  sizeFromFields,
  sizeText,
  updateBlock,
  updateInfill,
  updateMember,
  updatePlate,
  xLineName,
  zLineName,
} from '../core/design.ts';
import type { Design, DesignNode, GridAxis, PlateFit, ProfileChoice } from '../core/design.ts';
import { SHEETS, TINTS, sheetInfo, sheetTint } from '../core/sheets.ts';
import { BLOCKS, BLOCK_KINDS, blockParam, blockProfile, placementError } from '../core/blocks.ts';
import type { BlockKind, ParamSpec } from '../core/blocks.ts';
import { PROFILES, arcPoint, arcThrough, cutList, halfExtent, plateCorners, prepareScene, sectionAxes, sectionName, sub, norm } from '../core/scene.ts';
import type { Profile, ResolvedMember, ResolvedScene, SlopeUp, Vec3 } from '../core/scene.ts';
import { fmtNum } from '../lib/format.ts';
import { ModelView } from './ModelView.tsx';
import { ModelDrawing } from './ModelDrawing.tsx';
import { Icon } from './Icon.tsx';
import { Sheet } from './Sheet.tsx';
import { useCanvasGestures } from './canvasGestures.ts';
import { SketchReader } from './SketchReader.tsx';
import { BuilderHelp } from './BuilderHelp.tsx';
import type { HelpTopic } from './BuilderHelp.tsx';
import { PAD_W, SketchPad } from './SketchPad.tsx';
import { SKETCH_PAGE_MM, sketchToDesign } from '../core/sketch.ts';
import { designFromLayout } from '../core/fromLayout.ts';
import { DEFAULT_STRENGTH, checkStrength } from '../core/strength.ts';
import type { StrengthSettings } from '../core/strength.ts';
import { StrengthPanel } from './StrengthPanel.tsx';
import { centerBetween, defaultPivot, elementPoints, memberInView, moveElement, rollMatters, rollMember, rotateElement, snapDelta, snapTo, stepDelta, turnMember, turnToAngle } from '../core/move.ts';
import type { SketchLine } from '../core/sketch.ts';
import { classifyStroke, penSegment, scribbleTarget } from '../core/pen.ts';
import type { P2 } from '../core/pen.ts';
import { viewBoxOf } from '../core/viewport.ts';
import { toast } from './Toast.tsx';

type ViewKind = 'front' | 'side' | 'plan' | '3d' | 'sheet';
const FLAT = (k: ViewKind): k is 'front' | 'side' | 'plan' => k === 'front' || k === 'side' || k === 'plan';
interface View {
  kind: ViewKind;
  line: number;
}
type Selected = { kind: 'member' | 'infill' | 'block' | 'plate' | 'wall'; id: string } | null;
/** What two taps on the grid will place: a block, a plate, roofing sheets (a plate of סנטף), or an existing wall */
type Placing = BlockKind | 'plate' | 'sheet' | 'wall';
const PLATE_SPEC = { label: 'פח', about: 'משטח בין קווי הרשת: קיר, רצפה, כיסוי או פאנל.', place: 'גע בשתי פינות נגדיות של המשטח.' };
const SHEET_SPEC = {
  label: 'סנטף וקירוי',
  about: 'קירוי לגגון או לפרגולה: סנטף מלבני או גלי, PVC, פוליקרבונט חלול או מלא.',
  place: 'במבט על, בגובה הקירוי: גע בשתי פינות נגדיות.',
};
const WALL_SPEC = {
  label: 'קיר קיים',
  about: 'הקיר של הבית שהגגון או המעקה מתחברים אליו. לא נכנס לחיתוך ולמחיר, ומחזיק את החלקים בבדיקת החוזק.',
  place: 'בחזית או בצד: גע בפינה למטה ובפינה הנגדית למעלה, על הקו שבו הקיר.',
};
const placingSpec = (p: Placing) => (p === 'plate' ? PLATE_SPEC : p === 'sheet' ? SHEET_SPEC : p === 'wall' ? WALL_SPEC : BLOCKS[p]);
const PLATE_LIKE = (p: Placing | null): p is 'plate' | 'sheet' => p === 'plate' || p === 'sheet';
/** Placed by two opposite corners */
const CORNERS = (p: Placing | null) => PLATE_LIKE(p) || p === 'wall';
/** "4 חלקים, 6 פחים, קירוי אחד": the profile pieces, and the plates and roofing sheets when there are some */
const partsLine = (pieces: number, plates: number, sheets = 0) =>
  [
    pieces > 0 || plates + sheets === 0 ? `${pieces} חלקים` : null,
    plates === 1 ? 'פח אחד' : plates > 1 ? `${plates} פחים` : null,
    sheets === 1 ? 'קירוי אחד' : sheets > 1 ? `${sheets} משטחי קירוי` : null,
  ]
    .filter(Boolean)
    .join(', ');
type SheetState =
  | { kind: 'grid' }
  | { kind: 'profile' }
  | { kind: 'blocks' }
  | { kind: 'sketch' }
  | { kind: 'dim'; axis: GridAxis; index: number }
  | { kind: 'help'; topic: HelpTopic | null }
  | null;

const AXIS_I: Record<GridAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
/** For each 2D view: the axis across the screen, the axis up/down the screen, and the axis the view looks along */
const VIEW_AXES: Record<'front' | 'side' | 'plan', { u: GridAxis; v: GridAxis; p: GridAxis }> = {
  front: { u: 'x', v: 'y', p: 'z' },
  side: { u: 'z', v: 'y', p: 'x' },
  plan: { u: 'x', v: 'z', p: 'y' },
};
const VIEW_LABELS: Record<ViewKind, string> = { front: 'חזית', side: 'צד', plan: 'מבט על', '3d': 'תלת־ממד', sheet: 'גיליון' };
const AXIS_LABELS: Record<GridAxis, string> = { x: 'רוחב', y: 'גבהים', z: 'עומק' };

const DEFAULT_PROFILE: ProfileChoice = { profile: 'rect_tube', size: [60, 60, 3] };
const draftKey = (jobId: number) => `gva:design-draft:${jobId}`;
const profileKey = 'gva:builder-profile';
/** A pen has drawn here (a tablet): drawing mode means the pen, and fingers only pan */
const penKey = 'gva:builder-pen';
const drawKey = 'gva:builder-draw';
const strengthKey = 'gva:strength';
const sketchKey = (jobId: number) => `gva:sketch-draft:${jobId}`;

/** Drawing on the grid: off (taps on grid points), with a pen (fingers pan), or with a finger (two fingers pan) */
type DrawMode = 'off' | 'pen' | 'finger';

function loadJson<T>(key: string): T | null {
  try {
    const s = localStorage.getItem(key);
    return s ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
}
function saveJson(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the draft lives in memory only
  }
}

const lineName = (axis: GridAxis, i: number, grid: Design['grid']) =>
  axis === 'x' ? xLineName(i) : axis === 'z' ? zLineName(i) : fmtNum(gridLines(grid.y).at(i) ?? 0);

export function DesignBuilder({
  job,
  model,
  businessName,
  onSaved,
  after,
}: {
  job: JobDetail;
  model: JobModel;
  businessName: string;
  onSaved: (m: JobModel) => void;
  after?: ReactNode;
}) {
  // The newest version is what this opens: its own design when it was built here, else the AI's (or pasted) model
  // turned into one, so a small fix doesn't need the AI again
  const latest = model.history[0] ?? null;
  const savedDesign = useMemo(
    () => (latest?.source === 'builder' ? readDesign((model.layout as { design?: unknown } | null)?.design) : null),
    [model.layout, latest?.source],
  );
  const fromAi = useMemo(() => (savedDesign || !model.layout ? null : designFromLayout(model.layout)), [savedDesign, model.layout]);
  const baseline = savedDesign ?? fromAi?.design ?? null;
  // Unsaved changes on this phone count only on top of the version they were made on: a newer version (from AI,
  // or approved since) wins, so this tab always shows the model as it is now
  const [stored] = useState(() => loadJson<{ base?: unknown; design?: unknown }>(draftKey(job.id)));
  const [draftAtStart] = useState(() => (stored && stored.base === (latest?.id ?? null) ? readDesign(stored.design) : null));
  useEffect(() => {
    if (stored && !draftAtStart && model.layout != null) toast('השרטוט עודכן לגרסה החדשה של ההדמיה. שינויים שלא נשמרו בה נמחקו.');
    // once, when the tab opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [design, setDesign] = useState<Design>(() => draftAtStart ?? baseline ?? newDesign());
  const [history, setHistory] = useState<Design[]>([]);
  const [view, setView] = useState<View>({ kind: 'front', line: 0 });
  const [pending, setPending] = useState<DesignNode | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [current, setCurrent] = useState<ProfileChoice>(() => loadJson<ProfileChoice>(profileKey) ?? DEFAULT_PROFILE);
  const [placing, setPlacing] = useState<Placing | null>(null);
  // A piece being moved: dragged on the grid or stepped with the arrows, until "סיום"
  const [moving, setMovingState] = useState<Selected>(null);
  // While moving, a tap picks a piece to snap to, or the two to centre between (the first one kept meanwhile)
  const [picking, setPicking] = useState<{ mode: 'snap' } | { mode: 'center'; first: Selected } | null>(null);
  // The end a moving member turns about, when Yaal picked one (otherwise its lower end, `defaultPivot`)
  const [pivotPick, setPivotPick] = useState<'a' | 'b' | null>(null);
  const setMoving = (s: Selected) => {
    setMovingState(s);
    setPicking(null);
    setPivotPick(null);
  };
  // The strength check: its sheet, colours in the 3D view, and the loads it assumes (kept for every job)
  const [checking, setChecking] = useState(false);
  const [tinted, setTinted] = useState(false);
  const [strength, setStrengthState] = useState<StrengthSettings>(() => ({ ...DEFAULT_STRENGTH, ...(loadJson<Partial<StrengthSettings>>(strengthKey) ?? {}) }));
  const setStrength = (next: StrengthSettings) => {
    setStrengthState(next);
    saveJson(strengthKey, next);
  };
  // What the AI said about a sketch it read: things it guessed, and how many pieces it left out
  const [fromSketch, setFromSketch] = useState<{ notes: string[]; missed: number; from?: 'ai' } | null>(() =>
    fromAi && !draftAtStart && fromAi.notes.length > 0 ? { notes: fromAi.notes, missed: 0, from: 'ai' } : null,
  );
  // Drawing by hand on the grid: a finger on the phone, or a pen on a tablet, where it turns on by itself the first
  // time a pen touches the grid
  const [draw, setDrawMode] = useState<DrawMode>(() => {
    const stored = loadJson<string>(drawKey);
    if (stored === 'pen' || stored === 'finger') return stored;
    return loadJson<boolean>(penKey) === true ? 'pen' : 'off';
  });
  const setDraw = (mode: DrawMode) => {
    setDrawMode(mode);
    saveJson(drawKey, mode === 'off' ? null : mode);
  };
  const penSeen = () => {
    if (draw === 'pen') return;
    saveJson(penKey, true);
    setDraw('pen');
    toast('מצב עט: מותחים קו בעט, קשקוש מוחק, אצבעות מזיזות.');
  };
  // A sketch by hand on a blank page, before the grid (null when not sketching); kept on the device meanwhile
  const [sketch, setSketchLines] = useState<SketchLine[] | null>(() => loadJson<SketchLine[]>(sketchKey(job.id)));
  const [sketchUndo, setSketchUndo] = useState<SketchLine[][]>([]);
  const setSketch = (next: SketchLine[] | null) => {
    setSketchLines(next);
    saveJson(sketchKey(job.id), next);
  };
  const [saving, setSaving] = useState(false);

  const savedText = useMemo(() => (baseline ? JSON.stringify(baseline) : ''), [baseline]);
  const edited = JSON.stringify(design) !== savedText;
  useEffect(() => saveJson(draftKey(job.id), edited ? { base: latest?.id ?? null, design } : null), [design, edited, job.id, latest?.id]);

  const layout = useMemo(() => compileDesign(design, job.title), [design, job.title]);
  // Saved before the joint rules changed: the same design now cuts differently, so offer to save it again
  const outdated = useMemo(
    () => !edited && !!savedDesign && JSON.stringify((model.layout as { members?: unknown } | null)?.members) !== JSON.stringify(layout.members),
    [edited, savedDesign, model.layout, layout],
  );
  const dirty = edited || outdated;
  const prepared = useMemo(() => prepareScene(layout), [layout]);
  const usable = prepared.errors.length === 0 && prepared.scene.members.length + prepared.scene.plates.length > 0;
  const cut = useMemo(() => (usable ? cutList(prepared.scene) : null), [usable, prepared]);
  const lengths = useMemo(() => memberCutLengths(design), [design]);
  const report = useMemo(() => ((checking || tinted) && usable ? checkStrength(prepared.scene, strength) : null), [checking, tinted, usable, prepared, strength]);

  /** Every change goes through here, so one tap of "undo" takes it back */
  const change = (next: Design) => {
    if (next === design) return;
    setHistory((h) => [...h.slice(-49), design]);
    setDesign(next);
  };
  const undo = () => {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setDesign(prev);
    setSelected(null);
    setPending(null);
  };

  const tapNode = (n: DesignNode) => {
    setSelected(null);
    if (!pending) return setPending(n);
    if (pending.join() === n.join()) return setPending(null);
    if (placing === 'wall') {
      const wrong = wallError(pending, n);
      if (wrong) return toast(wrong);
      const { design: next, id } = addWall(design, pending, n);
      if (!id) return;
      change(next);
      setPlacing(null);
      setPending(null);
      setSelected({ kind: 'wall', id });
      return;
    }
    if (PLATE_LIKE(placing)) {
      const wrong = plateError(pending, n);
      if (wrong) return toast(wrong);
      const { design: next, id } = addPlate(design, pending, n, 3, placing === 'sheet' ? 'pc_trapeze' : undefined);
      if (!id) return;
      change(next);
      setPlacing(null);
      setPending(null);
      setSelected({ kind: 'plate', id });
      return;
    }
    if (placing) {
      const wrong = placementError(placing, pending, n);
      if (wrong) return toast(wrong);
      // A ladder's rungs run across the view it was placed in
      const { design: next, id } = addBlock(design, placing, pending, n, placing === 'ladder' ? { across: view.kind === 'side' ? 1 : 0 } : {});
      if (!id) return;
      change(next);
      setPlacing(null);
      setPending(null);
      setSelected({ kind: 'block', id });
      return;
    }
    const { design: next, id } = addMember(design, pending, n, current);
    if (id) change(next);
    setPending(n); // keep drawing from here
  };

  /** A pen line in the current view: its ends become grid points (new grid lines where they fall between lines) */
  const penLine = (from: { u: number; v: number }, to: { u: number; v: number }, tol: number) => {
    if (!axes) return;
    const r = penSegment(design, axes, line, from, to, tol, draw === 'finger' ? 10 : 8);
    setPending(null);
    setSelected(null);
    if (r.a.join() === r.b.join()) return;
    if (placing === 'wall') {
      const wrong = wallError(r.a, r.b);
      if (wrong) return toast(wrong);
      const wall = addWall(r.design, r.a, r.b);
      if (!wall.id) return;
      change(wall.design);
      setPlacing(null);
      setSelected({ kind: 'wall', id: wall.id });
      return;
    }
    if (PLATE_LIKE(placing)) {
      const wrong = plateError(r.a, r.b);
      if (wrong) return toast(wrong);
      const plate = addPlate(r.design, r.a, r.b, 3, placing === 'sheet' ? 'pc_trapeze' : undefined);
      if (!plate.id) return;
      change(plate.design);
      setPlacing(null);
      setSelected({ kind: 'plate', id: plate.id });
      return;
    }
    if (placing) {
      const wrong = placementError(placing, r.a, r.b);
      if (wrong) return toast(wrong);
      const placed = addBlock(r.design, placing, r.a, r.b, placing === 'ladder' ? { across: view.kind === 'side' ? 1 : 0 } : {});
      if (!placed.id) return;
      change(placed.design);
      setPlacing(null);
      setSelected({ kind: 'block', id: placed.id });
      return;
    }
    const m = addMember(r.design, r.a, r.b, current);
    change(m.design);
    if (r.added > 0) toast(r.added === 1 ? 'נוסף קו רשת. גע במידה כדי לתקן אותה.' : `נוספו ${r.added} קווי רשת. גע במידה כדי לתקן.`);
  };

  /** A sketch read into a design: it replaces the drawing (undo brings it back) and opens in the front view */
  const sketchRead = (next: Design, notes: string[], problems: string[]) => {
    change(next);
    setSheet(null);
    setSelected(null);
    setPending(null);
    setPlacing(null);
    setView({ kind: 'front', line: 0 });
    setFromSketch({ notes, missed: problems.length });
    toast('הסקיצה נקראה. בודקים את המידות ומתקנים בנגיעה.');
  };

  /** A scribble over a piece removes it (or "מחק" on a piece picked in 3D) */
  const erase = (s: Selected) => {
    if (!s) return;
    if (s.kind === 'member') change(removeMember(design, s.id));
    else if (s.kind === 'infill') change(removeInfill(design, s.id));
    else if (s.kind === 'plate') change(removePlate(design, s.id));
    else if (s.kind === 'wall') change(removeWall(design, s.id));
    else change(removeBlock(design, s.id));
    setSelected(null);
    toast('נמחק. אפשר לבטל.');
  };

  const pickProfile = (c: ProfileChoice) => {
    setCurrent(c);
    saveJson(profileKey, c);
  };

  const save = async () => {
    if (!usable) return toast('צריך לפחות חלק אחד כדי לשמור');
    setSaving(true);
    try {
      const m = await api.saveModel(job.id, layout, { source: 'builder', mode: baseline ? 'edit' : 'new' });
      saveJson(draftKey(job.id), null);
      onSaved(m);
      toast('נשמר');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    saveJson(draftKey(job.id), null);
    setHistory((h) => [...h, design]);
    setDesign(baseline ?? newDesign());
    setSelected(null);
    setPending(null);
  };

  const axes = FLAT(view.kind) ? VIEW_AXES[view.kind] : null;
  const planeLines = axes ? design.grid[axes.p].length + 1 : 1;
  const line = Math.min(view.line, planeLines - 1);
  const setKind = (kind: ViewKind) => {
    if (!FLAT(kind)) setMoving(null);
    setView({ kind, line: 0 });
    setPending(null);
  };
  const startBlock = (kind: Placing) => {
    setSheet(null);
    setSelected(null);
    setPending(null);
    setPlacing(kind);
    if (kind === 'plate') {
      if (!FLAT(view.kind)) setView({ kind: 'front', line: 0 });
    } else if (kind === 'wall') {
      // A wall stands: marked in the front or side view
      if (!FLAT(view.kind) || view.kind === 'plan') setView({ kind: 'front', line: 0 });
    } else if (kind === 'sheet') {
      // A roof is marked in plan, at its height, and needs depth
      if (design.grid.z.length === 0) {
        change(addBay(design, 'z'));
        toast('נוסף עומק של 1,000 מ״מ. אפשר לשנות אותו במידה.');
      }
      if (view.kind !== 'plan') setView({ kind: 'plan', line: design.grid.y.length });
    } else if (kind === 'tank') {
      // A tank is marked in plan, on the level it stands on, and needs depth
      if (design.grid.z.length === 0) {
        change(addBay(design, 'z'));
        toast('נוסף עומק של 1,000 מ״מ. אפשר לשנות אותו במידה.');
      }
      if (view.kind !== 'plan') setView({ kind: 'plan', line: 0 });
    } else if (kind === 'platform') {
      // A platform is marked in plan, on a level above the ground, and needs depth
      if (design.grid.z.length === 0) {
        change(addBay(design, 'z'));
        toast('נוסף עומק של 1,000 מ״מ. אפשר לשנות אותו במידה.');
      }
      if (view.kind !== 'plan' || view.line === 0) setView({ kind: 'plan', line: design.grid.y.length });
    } else if (!FLAT(view.kind) || view.kind === 'plan') setView({ kind: 'front', line: 0 });
  };

  /** Drawing by hand on a blank page first; the grid comes from the drawing afterwards */
  const startSketch = () => {
    setSelected(null);
    setPending(null);
    setPlacing(null);
    setSketchUndo([]);
    setSketch([]);
  };
  const finishSketch = () => {
    if (!sketch?.length) return;
    change(sketchToDesign(sketch, { mmPerUnit: SKETCH_PAGE_MM / PAD_W, choice: current, material: design.material }));
    setSketch(null);
    setView({ kind: 'front', line: 0 });
    toast('השרטוט מוכן. כותבים מידה אחת שנמדדה, וכל השאר מתכוונן לפיה.');
  };
  /** The flat view that shows a piece best: the plane it lies in, or the plan at its first point */
  const viewOf = (s: NonNullable<Selected>): View => {
    const pts = elementPoints(design, s);
    const same = (k: 0 | 1 | 2) => pts.every((q) => Math.abs(q[k] - pts[0][k]) < 0.5);
    const lineAt = (axis: GridAxis, k: 0 | 1 | 2) => Math.max(0, gridLines(design.grid[axis]).findIndex((l) => Math.abs(l - (pts[0]?.[k] ?? 0)) < 0.5));
    if (same(2)) return { kind: 'front', line: lineAt('z', 2) };
    if (same(0)) return { kind: 'side', line: lineAt('x', 0) };
    return { kind: 'plan', line: lineAt('y', 1) };
  };
  const startMove = (s: NonNullable<Selected>) => {
    setSelected(null);
    setPending(null);
    setPlacing(null);
    if (draw !== 'off') setDraw('off');
    // Stay in the view if the piece lies in it, otherwise go to the one it lies in
    const here = FLAT(view.kind) ? VIEW_AXES[view.kind] : null;
    const plane = here ? (gridLines(design.grid[here.p]).at(view.line) ?? 0) : 0;
    const shown = here && elementPoints(design, s).every((q) => Math.abs(q[AXIS_I[here.p]] - plane) < 0.5);
    if (!shown) setView(viewOf(s));
    setMoving(s);
  };
  const moveBy = (delta: Vec3) => {
    if (!moving) return;
    const r = moveElement(design, moving, delta);
    if ('error' in r) toast(r.error);
    else change(r.design);
  };
  /** A piece in a few words, to say which one was picked */
  const nameOf = (s: NonNullable<Selected>): string => {
    if (s.kind === 'member') {
      const m = design.members.find((x) => x.id === s.id);
      return m ? (m.label ?? sectionName(m.profile, m.size, design.material)) : 'החלק';
    }
    if (s.kind === 'block') {
      const k = design.blocks.find((x) => x.id === s.id);
      return k ? BLOCKS[k.kind].label : 'הבלוק';
    }
    if (s.kind === 'plate') return design.plates.find((x) => x.id === s.id)?.sheet ? 'הקירוי' : 'הפח';
    if (s.kind === 'wall') return 'הקיר';
    return 'המילוי';
  };
  /** One grid line along the view's across (u) or second (v) axis */
  const stepMove = (axis: GridAxis, sign: 1 | -1) => {
    if (!moving) return;
    const d = stepDelta(design, moving, axis, sign);
    if (d === null) return toast('אין עוד קו לכיוון הזה. גוררים את החלק כדי להזיז רחוק יותר.');
    const delta: Vec3 = [0, 0, 0];
    delta[AXIS_I[axis]] = d;
    moveBy(delta);
  };
  /**
   * Turns a piece 90 degrees clockwise on screen in the view (in plan from the 3D view). Blocks stand on a level, so
   * they always turn in plan: stairs or a gate facing another way.
   */
  const rotate = (s: NonNullable<Selected>) => {
    if (s.kind === 'member' && axes && turnable) {
      // A member turns about its pivot end; clockwise on screen, or the other way if that leaves the grid
      const cw = turnMember(design, s.id, axes, pivot, -90);
      const r = 'design' in cw ? cw : turnMember(design, s.id, axes, pivot, 90);
      if ('error' in r) return toast(r.error);
      setPivotPick(pivot);
      change(r.design);
      return toast(`סובב 90 מעלות ב${VIEW_LABELS[view.kind]}`);
    }
    const kind = s.kind === 'block' || !FLAT(view.kind) ? 'plan' : view.kind;
    const r = rotateElement(design, s, VIEW_AXES[kind]);
    if ('error' in r) return toast(r.error);
    change(r.design);
    toast(`סובב 90 מעלות ב${VIEW_LABELS[kind]}`);
  };
  const guessed = guessCount(design);
  /** Deletes a segment of the grid: its two lines become one, and what stood only inside it goes */
  const deleteSpacing = (axis: GridAxis, index: number) => {
    const { design: next, removed } = removeSpacing(design, axis, index);
    if (next === design) return;
    change(next);
    setSheet(null);
    setSelected(null);
    toast(removed === 0 ? 'המקטע נמחק. אפשר לבטל.' : removed === 1 ? 'המקטע נמחק, ואיתו חלק אחד שעמד רק בו. אפשר לבטל.' : `המקטע נמחק, ואיתו ${removed} חלקים שעמדו רק בו. אפשר לבטל.`);
  };
  // A moving member that lies in this view turns freely: by its round end, or to a typed angle
  const turnable = moving?.kind === 'member' && axes ? memberInView(design, moving.id, axes) : null;
  const pivot: 'a' | 'b' = pivotPick ?? (moving?.kind === 'member' && axes ? defaultPivot(design, moving.id, axes) : 'a');
  /** Turns the moving member by `deg` (counterclockwise on screen) about its pivot */
  const turnBy = (deg: number) => {
    if (moving?.kind !== 'member' || !axes) return;
    const r = turnMember(design, moving.id, axes, pivot, deg);
    if ('error' in r) return toast(r.error);
    // The pivot stays where it was, even if the other end is now the lower one
    setPivotPick(pivot);
    change(r.design);
  };
  const turnTo = (deg: number) => {
    if (moving?.kind !== 'member' || !axes) return;
    const t = turnToAngle(design, moving.id, axes, pivot, deg);
    if (t !== null) turnBy(t);
  };

  const sel = selected;
  const selMember = sel?.kind === 'member' ? design.members.find((m) => m.id === sel.id) : undefined;
  const selInfill = sel?.kind === 'infill' ? design.infills.find((f) => f.id === sel.id) : undefined;
  const selBlock = sel?.kind === 'block' ? design.blocks.find((k) => k.id === sel.id) : undefined;
  const selPlate = sel?.kind === 'plate' ? design.plates.find((p) => p.id === sel.id) : undefined;
  const selWall = sel?.kind === 'wall' ? design.walls?.find((w) => w.id === sel.id) : undefined;

  return (
    <div>
      {sketch ? (
        <div>
          <p className="px-1 text-[0.9rem] font-semibold">ציור ביד, מבט מהחזית</p>
          <div className="mt-1.5">
            <SketchPad
              lines={sketch}
              onLines={(next) => {
                setSketchUndo((h) => [...h.slice(-49), sketch]);
                setSketch(next);
              }}
              fingers={draw !== 'pen'}
              onPenSeen={penSeen}
            />
          </div>
          <p className="mt-1.5 px-1 text-[0.85rem] text-muted">
            {draw === 'pen'
              ? 'מותחים קווים בעט. קו עקום מתיישר ונצמד למה שכבר מצויר, קשקוש מוחק, אצבעות מזיזות.'
              : 'מותחים קווים באצבע. קו עקום מתיישר ונצמד למה שכבר מצויר, קשקוש מוחק, שתי אצבעות מזיזות.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => setSheet({ kind: 'profile' })} className="btn-secondary min-h-11 flex-1 px-3 text-[0.9rem]">
              <Icon name="frame" size={18} />
              <span className="truncate">{sectionName(current.profile, current.size, design.material)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const prev = sketchUndo.at(-1);
                if (!prev) return;
                setSketchUndo((h) => h.slice(0, -1));
                setSketch(prev);
              }}
              disabled={sketchUndo.length === 0}
              aria-label="בטל"
              className="btn-secondary min-h-11 px-3 disabled:opacity-40"
            >
              <Icon name="undo" size={18} />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button type="button" onClick={finishSketch} disabled={sketch.length === 0} className="btn-primary flex-1 disabled:opacity-50">
              <Icon name="ruler" />
              המשך למידות
            </button>
            <button type="button" onClick={() => setSketch(null)} className="min-h-11 shrink-0 px-2 text-[0.9rem] text-muted underline underline-offset-4">
              ביטול
            </button>
          </div>
        </div>
      ) : (
        <>
      {model.layout != null && !savedDesign && (
        <p className="mb-3 rounded-md bg-accent-soft px-3 py-2.5 text-[0.9rem]">
          {fromAi
            ? 'ההדמיה של ה־AI פתוחה כאן לעריכה. שמירה תיצור גרסה חדשה, והקודמת נשארת בגרסאות.'
            : 'את ההדמיה הנוכחית אי אפשר לפתוח כאן. שמירה כאן תיצור גרסה חדשה במקומה, ואפשר לבטל.'}
        </p>
      )}

      <div className="grid grid-cols-5 rounded-md border border-line-strong bg-card p-0.5" role="tablist" aria-label="תצוגה">
        {(['front', 'side', 'plan', '3d', 'sheet'] as ViewKind[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={view.kind === k}
            onClick={() => setKind(k)}
            className={`min-h-10 rounded-[5px] text-[0.85rem] font-semibold ${view.kind === k ? 'bg-ink text-white' : 'text-muted'}`}
          >
            {VIEW_LABELS[k]}
          </button>
        ))}
      </div>

      {axes && (
        <div className="mt-2 flex items-center gap-1">
          <button
            type="button"
            onClick={() => setView({ ...view, line: Math.max(0, line - 1) })}
            disabled={line === 0}
            aria-label="הקו הקודם"
            className="grid h-10 w-10 place-items-center rounded-md text-ink disabled:opacity-30"
          >
            <Icon name="back" size={20} />
          </button>
          <span className="min-w-0 flex-1 text-center text-[0.85rem] text-muted">
            {axes.p === 'y' ? `גובה ${lineName('y', line, design.grid)}` : `קו ${lineName(axes.p, line, design.grid)}`}
            {planeLines > 1 ? ` (${line + 1} מתוך ${planeLines})` : ''}
          </span>
          <button
            type="button"
            onClick={() => setView({ ...view, line: Math.min(planeLines - 1, line + 1) })}
            disabled={line >= planeLines - 1}
            aria-label="הקו הבא"
            className="grid h-10 w-10 place-items-center rounded-md text-ink disabled:opacity-30"
          >
            <Icon name="forward" size={20} />
          </button>
        </div>
      )}

      {fromSketch && (fromSketch.notes.length > 0 || fromSketch.missed > 0) && (
        <div className="mt-2 rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">{fromSketch.from === 'ai' ? 'מההדמיה של ה־AI, לבדוק:' : 'מהסקיצה, לבדוק:'}</p>
            <button type="button" onClick={() => setFromSketch(null)} aria-label="סגור" className="shrink-0 text-muted">
              <Icon name="close" size={18} />
            </button>
          </div>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {fromSketch.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
            {fromSketch.missed > 0 && <li>{fromSketch.missed === 1 ? 'פרט אחד לא נקרא ונשאר בחוץ' : `${fromSketch.missed} פרטים לא נקראו ונשארו בחוץ`}</li>}
          </ul>
        </div>
      )}

      <div className="mt-1">
        {!FLAT(view.kind) && !(usable && cut) ? (
          <p className="plate rounded-md p-5 text-center text-muted">עוד אין חלקים. בחזית, גע בשתי נקודות ברשת.</p>
        ) : view.kind === '3d' && cut ? (
          <>
          {tinted && report && (
            <div className="mb-1.5 flex items-center gap-3 rounded-md bg-sunken px-3 py-1.5 text-[0.85rem]">
              {(
                [
                  ['bg-ok', 'עומד'],
                  ['bg-accent', 'קרוב לגבול'],
                  ['bg-danger', 'חלש מדי'],
                ] as const
              ).map(([bg, label]) => (
                <span key={label} className="flex items-center gap-1.5">
                  <span className={`h-2.5 w-2.5 rounded-full ${bg}`} />
                  {label}
                </span>
              ))}
              <button type="button" onClick={() => setTinted(false)} className="ms-auto min-h-9 px-1 font-semibold text-muted underline underline-offset-4">
                הסתר
              </button>
            </div>
          )}
          <ModelView
            prepared={prepared}
            cut={cut}
            designKey="builder"
            title={job.title}
            tints={tinted && report ? report.verdicts : null}
            onEdit={(id) => {
              const s = elementOf(design, id);
              if (!s) return false;
              setPending(null);
              setPlacing(null);
              setSelected(s);
              return true;
            }}
            onDelete={(id) => {
              const s = elementOf(design, id);
              if (!s) return false;
              erase(s);
              return true;
            }}
          />
          </>
        ) : view.kind === 'sheet' && cut ? (
          <ModelDrawing scene={prepared.scene} cut={cut} businessName={businessName} />
        ) : axes && axes.u === 'z' && design.grid.z.length === 0 ? (
          <p className="plate rounded-md p-5 text-center text-muted">
            אין עומק. מוסיפים עומק ב
            <button type="button" onClick={() => setSheet({ kind: 'grid' })} className="font-semibold text-accent underline underline-offset-4">
              רשת
            </button>
            .
          </p>
        ) : axes ? (
          <GridCanvas
            key={`${view.kind}-${line}`}
            design={design}
            scene={prepared.scene}
            axes={axes}
            line={line}
            pending={pending}
            selected={moving ?? selected}
            onNode={(n) => !moving && tapNode(n)}
            onPick={(s) => {
              if (moving) {
                if (!picking || !s) return;
                if (picking.mode === 'snap') {
                  const r = snapTo(design, prepared.scene, moving, s, axes);
                  setPicking(null);
                  if ('error' in r) return toast(r.error);
                  change(r.design);
                  const mm = fmtNum(Math.round(r.mm));
                  return toast(r.how === 'stretch' ? `${r.grew ? 'הוארך' : 'קוצר'} ב־${mm} מ״מ, עד ${nameOf(s)}` : `הוזז ${mm} מ״מ, עד ${nameOf(s)}`);
                }
                if (!picking.first) return setPicking({ mode: 'center', first: s });
                const r = centerBetween(design, prepared.scene, moving, picking.first, s, axes);
                setPicking(null);
                if ('error' in r) return toast(r.error);
                change(r.design);
                toast(r.gap >= 0.5 ? `באמצע: ${fmtNum(Math.round(r.gap))} מ״מ מכל צד` : r.gap <= -0.5 ? `באמצע, אבל לא נכנס: חסרים ${fmtNum(Math.round(-2 * r.gap))} מ״מ` : 'באמצע');
                return;
              }
              setPending(null);
              setPlacing(null);
              setSelected(s);
            }}
            moving={moving}
            pivot={turnable ? pivot : null}
            onTurn={turnBy}
            onPivot={(end) => {
              if (end === pivot) return toast('זה הקצה שהחלק מסתובב סביבו. גוררים את הקצה השני.');
              setPivotPick(end);
              toast('עכשיו החלק מסתובב סביב הקצה הזה.');
            }}
            onDrag={(du, dv) => {
              const delta: Vec3 = [0, 0, 0];
              delta[AXIS_I[axes.u]] = du;
              delta[AXIS_I[axes.v]] = dv;
              moveBy(delta);
            }}
            onDim={(axis, index) => setSheet({ kind: 'dim', axis, index })}
            draw={draw}
            onPenSeen={penSeen}
            onPenLine={penLine}
            onErase={erase}
          />
        ) : null}
      </div>

      {moving && axes && picking ? (
        <div className="mt-1.5 flex items-start gap-2 rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">
          <p className="min-w-0 flex-1">
            <span className="font-semibold">{picking.mode === 'snap' ? 'הצמדה: ' : 'מרכוז: '}</span>
            {picking.mode === 'snap'
              ? 'גע בחלק שאליו להצמיד. החלק לא מסתובב: מתארך עד אליו, או זז עד שהוא נוגע בו.'
              : picking.first
                ? `נבחר ${nameOf(picking.first)}. עכשיו גע בחלק השני.`
                : 'גע בשני החלקים שביניהם יעמוד החלק, אחד אחרי השני.'}
          </p>
          <button type="button" onClick={() => setPicking(null)} className="min-h-10 shrink-0 px-1 font-semibold text-muted underline underline-offset-4">
            ביטול
          </button>
        </div>
      ) : moving && axes ? (
        <div className="mt-1.5 rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">
          <p>
            <HelpLink onOpen={() => setSheet({ kind: 'help', topic: turnable ? 'turn' : 'move' })} />
            <span className="font-semibold">הזזה: </span>
            {turnable ? 'גוררים את החלק, או בחצים. לסיבוב: גוררים את הקצה העגול.' : 'גוררים את החלק באצבע, או בחצים קו אחד בכל פעם.'}
          </p>
          <div className="mt-2 flex items-center gap-1.5" dir="ltr">
            {(
              [
                ['←', 'שמאלה', axes.u, -1],
                ['→', 'ימינה', axes.u, 1],
                ['↑', 'למעלה', axes.v, axes.v === 'y' ? 1 : -1],
                ['↓', 'למטה', axes.v, axes.v === 'y' ? -1 : 1],
              ] as const
            ).map(([glyph, label, axis, sign]) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                onClick={() => stepMove(axis, sign)}
                className="grid h-11 w-11 place-items-center rounded-md border border-line-strong bg-card text-[1.2rem] font-semibold"
              >
                {glyph}
              </button>
            ))}
            <button type="button" onClick={() => setMoving(null)} className="btn-primary ms-auto min-h-11 px-4">
              <Icon name="check" size={18} />
              סיום
            </button>
          </div>
          {turnable && <AngleRow key={`${moving.id}-${pivot}-${Math.round(turnable.deg * 10)}`} deg={turnable.deg} onSet={turnTo} />}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setPicking({ mode: 'snap' })} className="btn-secondary min-h-11 flex-1 px-2 text-[0.9rem]">
              <Icon name="link" size={18} />
              הצמד
            </button>
            <button type="button" onClick={() => setPicking({ mode: 'center', first: null })} className="btn-secondary min-h-11 flex-1 px-2 text-[0.9rem]">
              <Icon name="ruler" size={18} />
              מרכז
            </button>
            <button type="button" onClick={() => rotate(moving)} aria-label="סובב 90 מעלות" className="btn-secondary min-h-11 flex-1 px-2 text-[0.9rem]">
              <Icon name="rotate" size={18} />
              סובב
            </button>
          </div>
        </div>
      ) : placing ? (
        <div className="mt-1.5 flex items-start gap-2 rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">
          <p className="min-w-0 flex-1">
            <span className="font-semibold">{placingSpec(placing).label}: </span>
            {pending ? (CORNERS(placing) ? 'עכשיו הפינה הנגדית.' : 'עכשיו הנקודה השנייה.') : placingSpec(placing).place}
          </p>
          <button
            type="button"
            onClick={() => {
              setPlacing(null);
              setPending(null);
            }}
            className="shrink-0 font-semibold text-accent underline underline-offset-4"
          >
            ביטול
          </button>
        </div>
      ) : (
        FLAT(view.kind) && (
          <p className="mt-1.5 px-1 text-[0.85rem] text-muted">
            <HelpLink onOpen={() => setSheet({ kind: 'help', topic: null })} />
            {allGuessed(design)
              ? 'המידות בכתום מלא משוערות. כותבים מידה אחת שנמדדה, וכל השרטוט מתכוונן לפיה.'
              : draw === 'pen'
                ? 'מותחים קו בעט, גם בין קווי הרשת. קשקוש על חלק מוחק אותו. אצבעות מזיזות ומגדילות.'
                : draw === 'finger'
                  ? 'מותחים קו באצבע, גם בין קווי הרשת. קשקוש על חלק מוחק אותו. שתי אצבעות מזיזות.'
                  : pending
                    ? 'גע בנקודה הבאה כדי להוסיף חלק, או שוב באותה נקודה כדי לסיים.'
                    : guessed > 0
                      ? 'מידה בכתום מלא עדיין משוערת. גע בה כדי לכתוב את המידה שנמדדה.'
                      : 'גע בשתי נקודות כדי להוסיף חלק. גע בחלק או במידה כדי לשנות.'}
          </p>
        )
      )}
      {design.members.length === 0 && design.blocks.length === 0 && design.plates.length === 0 && !placing && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={startSketch} className="flex min-h-11 items-center justify-center gap-2 rounded-md border border-dashed border-line-strong px-2 text-[0.9rem] font-semibold">
            <Icon name="pencil" size={18} />
            לצייר ביד
          </button>
          <button type="button" onClick={() => setSheet({ kind: 'sketch' })} className="flex min-h-11 items-center justify-center gap-2 rounded-md border border-dashed border-line-strong px-2 text-[0.9rem] font-semibold">
            <Icon name="camera" size={18} />
            מתוכנית PDF או צילום
          </button>
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => setSheet({ kind: 'profile' })} className="btn-secondary min-h-11 flex-1 px-3 text-[0.9rem]">
          <Icon name="frame" size={18} />
          <span className="truncate">{sectionName(current.profile, current.size, design.material)}</span>
        </button>
        <button type="button" onClick={() => setSheet({ kind: 'blocks' })} className="btn-secondary min-h-11 px-3 text-[0.9rem]">
          <Icon name="stairs" size={18} />
          בלוק
        </button>
        <button type="button" onClick={() => setSheet({ kind: 'grid' })} className="btn-secondary min-h-11 px-3 text-[0.9rem]">
          <Icon name="ruler" size={18} />
          רשת
        </button>
        <button
          type="button"
          onClick={() => setDraw(draw !== 'off' ? 'off' : loadJson<boolean>(penKey) === true ? 'pen' : 'finger')}
          aria-pressed={draw !== 'off'}
          className={`flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-[0.9rem] font-semibold ${draw !== 'off' ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card'}`}
        >
          <Icon name="pencil" size={18} />
          {draw === 'pen' ? 'עט' : 'ציור'}
        </button>
        <button type="button" onClick={undo} disabled={history.length === 0} aria-label="בטל" className="btn-secondary min-h-11 px-3 disabled:opacity-40">
          <Icon name="undo" size={18} />
        </button>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={!dirty || saving || !usable} className="btn-primary flex-1 disabled:opacity-50">
          <Icon name="check" />
          {saving ? 'שומר...' : dirty ? 'שמור' : 'נשמר'}
        </button>
        {edited && baseline && (
          <button type="button" onClick={discard} className="min-h-11 shrink-0 px-2 text-[0.9rem] text-muted underline underline-offset-4">
            בטל שינויים
          </button>
        )}
      </div>
      {outdated && <p className="mt-1.5 px-1 text-[0.85rem] text-muted">אורכי החיתוך חושבו מחדש. שמור כדי לעדכן את השרטוט.</p>}
      {cut && (
        <p className="tnum mt-1.5 px-1 text-[0.85rem] text-muted">
          {partsLine(
            cut.pieces.reduce((s, p) => s + p.count, 0),
            cut.plates.reduce((s, p) => s + (p.sheet ? 0 : p.count), 0),
            cut.plates.reduce((s, p) => s + (p.sheet ? p.count : 0), 0),
          )}
          , בערך {fmtNum(Math.round(cut.totalKg))} ק״ג
          {guessed > 0 && <span className="text-accent">{guessed === 1 ? ', מידה אחת משוערת' : `, ${guessed} מידות משוערות`}</span>}
        </p>
      )}
      {usable && (
        <button type="button" onClick={() => setChecking(true)} className="btn-secondary mt-2 min-h-11 w-full text-[0.9rem]">
          <Icon name="gauge" size={18} />
          בדיקת חוזק
        </button>
      )}

      {after}
        </>
      )}

      <Sheet open={selMember !== undefined} onClose={() => setSelected(null)} title={selMember ? sectionName(selMember.profile, selMember.size, design.material) : ''}>
        {selMember && (
          <MoveRow
            onMove={() => startMove({ kind: 'member', id: selMember.id })}
            onRoll={rollMatters(selMember.profile, selMember.size) ? () => change(rollMember(design, selMember.id)) : undefined}
            roll={selMember.roll ?? 0}
          />
        )}
        {selMember && (
          <MemberEditor
            key={selMember.id}
            design={design}
            id={selMember.id}
            length={lengths.get(selMember.id) ?? 0}
            onChange={change}
            onClose={() => setSelected(null)}
          />
        )}
      </Sheet>
      <Sheet open={selInfill !== undefined} onClose={() => setSelected(null)} title="מילוי">
        {selInfill && (
          <MoveRow
            onMove={() => startMove({ kind: 'infill', id: selInfill.id })}
          />
        )}
        {selInfill && (
          <InfillEditor
            key={selInfill.id}
            design={design}
            id={selInfill.id}
            onChange={change}
            onClose={() => setSelected(null)}
          />
        )}
      </Sheet>
      <Sheet open={selBlock !== undefined} onClose={() => setSelected(null)} title={selBlock ? BLOCKS[selBlock.kind].label : ''}>
        {selBlock && (
          <MoveRow
            onMove={() => startMove({ kind: 'block', id: selBlock.id })}
          />
        )}
        {selBlock && (
          <BlockEditor
            key={selBlock.id}
            design={design}
            id={selBlock.id}
            onChange={change}
            onClose={() => setSelected(null)}
          />
        )}
      </Sheet>
      <Sheet open={selPlate !== undefined} onClose={() => setSelected(null)} title={selPlate?.sheet ? 'קירוי' : 'פח'}>
        {selPlate && (
          <MoveRow
            onMove={() => startMove({ kind: 'plate', id: selPlate.id })}
          />
        )}
        {selPlate && (
          <PlateEditor
            key={selPlate.id}
            design={design}
            id={selPlate.id}
            piece={prepared.scene.plates.find((p) => p.id === selPlate.id) ?? null}
            onChange={change}
            onClose={() => setSelected(null)}
          />
        )}
      </Sheet>
      <Sheet open={selWall !== undefined} onClose={() => setSelected(null)} title="קיר קיים">
        {selWall && <MoveRow onMove={() => startMove({ kind: 'wall', id: selWall.id })} />}
        {selWall && <WallEditor key={selWall.id} design={design} id={selWall.id} onChange={change} onClose={() => setSelected(null)} />}
      </Sheet>
      <Sheet open={checking} onClose={() => setChecking(false)} title="בדיקת חוזק">
        {checking && report && (
          <StrengthPanel
            report={report}
            hasWalls={(design.walls?.length ?? 0) > 0}
            settings={strength}
            onSettings={setStrength}
            title={job.title}
            businessName={businessName}
            tinted={tinted}
            onTint={(on) => {
              setTinted(on);
              if (!on) return;
              setChecking(false);
              setMoving(null);
              setView({ kind: '3d', line: 0 });
            }}
            onPick={(id) => {
              const s = elementOf(design, id);
              if (!s) return toast('את החלק הזה לא אפשר לפתוח מכאן.');
              setChecking(false);
              setSelected(s);
            }}
            onApply={(id, size) => {
              const s = elementOf(design, id);
              if (s?.kind === 'member') change(updateMember(design, s.id, { size }));
              else if (s?.kind === 'infill') change(updateInfill(design, s.id, { size }));
              else return false;
              return true;
            }}
          />
        )}
      </Sheet>
      <Sheet open={sheet?.kind === 'sketch'} onClose={() => setSheet(null)} title="לבנות מתוכנית או סקיצה">
        {sheet?.kind === 'sketch' && <SketchReader job={job} onRead={sketchRead} />}
      </Sheet>
      <Sheet open={sheet?.kind === 'blocks'} onClose={() => setSheet(null)} title="הוספה">
        <div className="space-y-2">
          <button type="button" onClick={() => setSheet({ kind: 'sketch' })} className="plate flex min-h-14 w-full flex-col items-start rounded-md px-3 py-2 text-start">
            <span className="font-semibold">מתוכנית PDF או סקיצה</span>
            <span className="text-[0.85rem] text-muted">תוכנית של מהנדס, שרטוט מהטאבלט או צילום של סקיצה: הרשת, המידות והחלקים ממנה. מחליף את מה שמשורטט.</span>
          </button>
          {(['plate', 'sheet', 'wall'] as const).map((k) => (
            <button key={k} type="button" onClick={() => startBlock(k)} className="plate flex min-h-14 w-full flex-col items-start rounded-md px-3 py-2 text-start">
              <span className="font-semibold">{placingSpec(k).label}</span>
              <span className="text-[0.85rem] text-muted">{placingSpec(k).about}</span>
            </button>
          ))}
          {BLOCK_KINDS.map((k) => (
            <button key={k} type="button" onClick={() => startBlock(k)} className="plate flex min-h-14 w-full flex-col items-start rounded-md px-3 py-2 text-start">
              <span className="font-semibold">{BLOCKS[k].label}</span>
              <span className="text-[0.85rem] text-muted">{BLOCKS[k].about}</span>
            </button>
          ))}
        </div>
      </Sheet>
      <Sheet open={sheet?.kind === 'profile'} onClose={() => setSheet(null)} title="פרופיל לחלקים חדשים">
        <ProfilePicker
          value={current}
          onChange={(c) => {
            pickProfile(c);
            setSheet(null);
          }}
        />
      </Sheet>
      <Sheet open={sheet?.kind === 'help'} onClose={() => setSheet(null)} title="איך עושים?">
        {sheet?.kind === 'help' && <BuilderHelp start={sheet.topic} />}
      </Sheet>
      <Sheet open={sheet?.kind === 'grid'} onClose={() => setSheet(null)} title="רשת">
        <GridEditor design={design} onChange={change} />
      </Sheet>
      <Sheet open={sheet?.kind === 'dim'} onClose={() => setSheet(null)} title={sheet?.kind === 'dim' ? `${AXIS_LABELS[sheet.axis]}: מקטע ${sheet.index + 1}` : ''}>
        {sheet?.kind === 'dim' && (
          <div className="space-y-3">
            <NumberEditor
              key={`${sheet.axis}${sheet.index}`}
              value={design.grid[sheet.axis][sheet.index]}
              onDone={(v) => {
                change(setSpacing(design, sheet.axis, sheet.index, v));
                setSheet(null);
              }}
            />
            {(sheet.axis === 'z' || design.grid[sheet.axis].length > 1) && (
              <>
                <button type="button" onClick={() => deleteSpacing(sheet.axis, sheet.index)} className="btn-secondary w-full text-danger">
                  <Icon name="trash" size={18} />
                  מחק את המקטע
                </button>
                <p className="text-center text-[0.85rem] text-muted">שני הקווים שלו מתאחדים, ומה שמעבר לו מתקרב.</p>
              </>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ canvas

const W = 360;
const M = { left: 60, right: 18, top: 30, bottom: 50 };
const MAX_H = 380;

function GridCanvas({
  design,
  scene,
  axes,
  line,
  pending,
  selected,
  onNode,
  onPick,
  onDim,
  draw,
  onPenSeen,
  onPenLine,
  onErase,
  moving,
  pivot,
  onTurn,
  onPivot,
  onDrag,
}: {
  design: Design;
  scene: ResolvedScene;
  axes: { u: GridAxis; v: GridAxis; p: GridAxis };
  line: number;
  pending: DesignNode | null;
  selected: Selected;
  onNode: (n: DesignNode) => void;
  onPick: (s: Selected) => void;
  onDim: (axis: GridAxis, index: number) => void;
  draw: DrawMode;
  onPenSeen: () => void;
  /** A pen line, its ends in mm along the view's across and up axes; `tol` is how near a grid line counts as on it */
  onPenLine: (from: { u: number; v: number }, to: { u: number; v: number }, tol: number) => void;
  onErase: (s: Selected) => void;
  /** A piece being moved: one finger drags it (snapping onto grid lines), and `onDrag` gets the move in mm */
  moving: Selected;
  /** A moving member that can turn: the end it turns about (its other end is a round handle to drag) */
  pivot: 'a' | 'b' | null;
  /** A turn of the moving member, degrees counterclockwise on screen */
  onTurn: (deg: number) => void;
  /** A tap on one of the moving member's ends */
  onPivot: (end: 'a' | 'b') => void;
  onDrag: (du: number, dv: number) => void;
}) {
  const { grid } = design;
  const U = gridLines(grid[axes.u]);
  const V = gridLines(grid[axes.v]);
  const plane = gridLines(grid[axes.p]).at(line) ?? 0;
  const ui = AXIS_I[axes.u];
  const vi = AXIS_I[axes.v];
  const pi = AXIS_I[axes.p];
  const uMax = Math.max(U.at(-1) ?? 0, 1);
  const vMax = Math.max(V.at(-1) ?? 0, 1);
  const k = Math.min((W - M.left - M.right) / uMax, (MAX_H - M.top - M.bottom) / vMax);
  const H = M.top + vMax * k + M.bottom;
  const up = axes.v === 'y';
  const sx = (u: number) => M.left + u * k;
  const sy = (v: number) => (up ? M.top + (vMax - v) * k : M.top + v * k);
  const svgRef = useRef<SVGSVGElement>(null);
  const [ink, setInk] = useState<P2[]>([]);
  // Filled in below, read when a pen stroke ends
  const pieces: { id: string; x1: number; y1: number; x2: number; y2: number; w: number }[] = [];
  const toMm = (p: P2) => ({ u: (p.x - M.left) / k, v: up ? vMax - (p.y - M.top) / k : (p.y - M.top) / k });
  const finger = draw === 'finger';
  const onStroke = (points: P2[]) => {
    // A few screen pixels whatever the zoom; a finger gets a little more room than a pen
    const tol = (finger ? 8 : 6) / zoomNow();
    const stroke = classifyStroke(points, tol);
    if (stroke.kind === 'line') onPenLine(toMm(stroke.from), toMm(stroke.to), ((finger ? 20 : 16) / zoomNow()) / k);
    else if (stroke.kind === 'scribble') {
      const id = scribbleTarget(points, pieces, 8 / zoomNow());
      if (id) onErase(pickOf(id));
      else toast('כדי למחוק, מקשקשים על החלק עצמו.');
    } else if (stroke.kind === 'other') toast('לא זוהה קו ישר. מותחים קו ישר, או מקשקשים על חלק כדי למחוק.');
  };
  // Dragging a piece: the move so far, snapped, in mm along the view's axes
  const [drag, setDrag] = useState<{ u: number; v: number } | null>(null);
  const dragOf = (points: P2[]) => {
    if (!moving || points.length === 0) return null;
    const a = points[0];
    const b = points[points.length - 1];
    const tol = 26 / zoomNow() / k;
    const rawU = (b.x - a.x) / k;
    const rawV = (up ? a.y - b.y : b.y - a.y) / k;
    return { u: snapDelta(design, moving, axes.u, rawU, tol), v: snapDelta(design, moving, axes.v, rawV, tol) };
  };
  // Turning a member: its ends on screen, the one it turns about and the round one to drag
  const seenMember = moving?.kind === 'member' && pivot ? memberInView(design, moving.id, axes) : null;
  const handles = seenMember ? { a: { x: sx(seenMember.a[0]), y: sy(seenMember.a[1]) }, b: { x: sx(seenMember.b[0]), y: sy(seenMember.b[1]) } } : null;
  const free: 'a' | 'b' = pivot === 'b' ? 'a' : 'b';
  const handleAt = (p: P2): 'a' | 'b' | null => {
    if (!handles) return null;
    const r = 26 / zoomNow();
    const near = (['a', 'b'] as const).filter((end) => Math.hypot(p.x - handles[end].x, p.y - handles[end].y) <= r);
    // Both in reach (a short piece, zoomed out): the round one wins, it is the one to drag
    return near.includes(free) ? free : (near[0] ?? null);
  };
  /** Dragging the round end: the turn so far, snapped to whole degrees and drawn to every 15 when within 3 */
  const [spin, setSpin] = useState<{ turn: number; acute: number } | null>(null);
  const spinOf = (points: P2[]) => {
    if (!handles || !pivot) return null;
    const P = handles[pivot];
    const H = handles[free];
    const C = points[points.length - 1];
    const toDeg = (r: number) => (r * 180) / Math.PI;
    const from = toDeg(Math.atan2(-(H.y - P.y), H.x - P.x));
    let to = Math.round(toDeg(Math.atan2(-(C.y - P.y), C.x - P.x)));
    const fifteen = Math.round(to / 15) * 15;
    if (Math.abs(to - fifteen) <= 3) to = fifteen;
    const turn = ((((to - from) % 360) + 540) % 360) - 180;
    const t = ((to % 180) + 180) % 180;
    return { turn, acute: t > 90 ? 180 - t : t };
  };
  const moved1 = (points: P2[]) => points.length > 0 && Math.hypot(points[points.length - 1].x - points[0].x, points[points.length - 1].y - points[0].y) * zoomNow() > 6;
  const dragging = moving
    ? {
        onMove: (points: P2[]) => {
          // An empty stroke: it ended, or a second finger came down to pinch
          if (points.length === 0) {
            setSpin(null);
            setDrag(null);
            return;
          }
          // From the round end it turns; from anywhere else (the pivot end too) it moves
          if (handleAt(points[0]) === free) setSpin(moved1(points) ? spinOf(points) : null);
          else setDrag(dragOf(points));
        },
        onEnd: (points: P2[]) => {
          setSpin(null);
          setDrag(null);
          if (points.length === 0) return;
          // (A tap on an end never gets here: it is a click on the end's own circle, below)
          if (handleAt(points[0]) === free) {
            const s = spinOf(points);
            if (s && Math.abs(s.turn) >= 0.5) onTurn(s.turn);
            return;
          }
          const d = dragOf(points);
          if (d && (d.u !== 0 || d.v !== 0)) onDrag(d.u, d.v);
        },
        fingers: true,
      }
    : null;
  const gestures = useCanvasGestures(svgRef, W, H, dragging ?? (draw !== 'off' ? { onMove: setInk, onEnd: onStroke, fingers: finger } : null), onPenSeen);
  const zoomNow = () => gestures.view.zoom;
  // Points, labels and measurement pills keep their size on screen at any zoom
  const z = 1 / gestures.view.zoom;
  const nodeAt = (a: number, b: number): DesignNode => {
    const n: DesignNode = [0, 0, 0];
    n[ui] = a;
    n[vi] = b;
    n[pi] = line;
    return n;
  };

  // Blocks placed in this plane are drawn whole, as seen from the view
  const blockOf = (id: string) => {
    const base = id.split('#')[0];
    return base.includes('/') ? base.split('/')[0] : null;
  };
  const own = new Set(design.blocks.filter((k) => k.a[pi] === line && k.b[pi] === line).map((k) => k.id));
  const eu: Vec3 = [0, 0, 0];
  eu[ui] = 1;
  const ev: Vec3 = [0, 0, 0];
  ev[vi] = 1;
  const seen: { m: ResolvedMember; points: string; w: number }[] = [];
  const seenEnds: { m: ResolvedMember; x: number; y: number; w: number; h: number }[] = [];
  const seenPlates: { id: string; x: number; y: number; w: number; h: number }[] = [];

  // Members lying in this plane are drawn along their length; ones crossing it, as their section
  const inPlane: { m: ResolvedMember; x1: number; y1: number; x2: number; y2: number; w: number }[] = [];
  const crossing: { m: ResolvedMember; x: number; y: number; w: number; h: number }[] = [];
  for (const m of scene.members) {
    const block = blockOf(m.id);
    if (block && own.has(block)) {
      const d = norm(sub(m.to, m.from));
      const { f, n } = sectionAxes(d);
      const du = m.to[ui] - m.from[ui];
      const dv = m.to[vi] - m.from[vi];
      if (Math.hypot(du, dv) < 1 && !m.via) {
        seenEnds.push({ m, x: sx(m.from[ui]), y: sy(m.from[vi]), w: Math.max(4, 2 * halfExtent(m, f, n, eu) * k), h: Math.max(4, 2 * halfExtent(m, f, n, ev) * k) });
        continue;
      }
      const arc = m.via ? arcThrough(m.from, m.via, m.to) : null;
      const pts: Vec3[] = arc ? Array.from({ length: 13 }, (_, i) => arcPoint(arc, i / 12)) : [m.from, m.to];
      const perp: Vec3 = [0, 0, 0];
      const l = Math.hypot(du, dv) || 1;
      perp[ui] = -dv / l;
      perp[vi] = du / l;
      seen.push({ m, points: pts.map((q) => `${sx(q[ui])},${sy(q[vi])}`).join(' '), w: arc ? 2.5 : Math.max(2, 2 * halfExtent(m, f, n, perp) * k) });
      pieces.push({ id: m.id, x1: sx(m.from[ui]), y1: sy(m.from[vi]), x2: sx(m.to[ui]), y2: sy(m.to[vi]), w: 4 });
      continue;
    }
    const a = m.from;
    const b = m.to;
    if (Math.abs(a[pi] - plane) < 1 && Math.abs(b[pi] - plane) < 1) {
      const d = norm(sub(b, a));
      const perp: Vec3 = [0, 0, 0];
      perp[ui] = -d[vi];
      perp[vi] = d[ui];
      const { f, n } = sectionAxes(d);
      inPlane.push({ m, x1: sx(a[ui]), y1: sy(a[vi]), x2: sx(b[ui]), y2: sy(b[vi]), w: Math.max(3, 2 * halfExtent(m, f, n, perp) * k) });
      pieces.push({ id: m.id, x1: sx(a[ui]), y1: sy(a[vi]), x2: sx(b[ui]), y2: sy(b[vi]), w: Math.max(3, 2 * halfExtent(m, f, n, perp) * k) });
    } else if (Math.min(a[pi], b[pi]) <= plane + 1 && Math.max(a[pi], b[pi]) >= plane - 1) {
      const d = norm(sub(b, a));
      if (Math.abs(d[pi]) < 0.99) continue;
      const { f, n } = sectionAxes(d);
      crossing.push({ m, x: sx(a[ui]), y: sy(a[vi]), w: Math.max(6, 2 * halfExtent(m, f, n, eu) * k), h: Math.max(6, 2 * halfExtent(m, f, n, ev) * k) });
    }
  }
  // Plates of the design, and of blocks placed in another view: face on when they lie on (or by) this plane, as a
  // thin strip when they cross it
  const sheets: { id: string; x: number; y: number; w: number; h: number; face: boolean }[] = [];
  /** Sloped plates (roofs): their outline as the view sees it */
  const slopes: { id: string; points: string; face: boolean }[] = [];
  for (const p of scene.plates) {
    const block = blockOf(p.id);
    if (block ? own.has(block) : !design.plates.some((d) => d.id === p.id)) continue;
    if (p.slope) {
      const corners = plateCorners(p);
      const along = corners.map((c) => c[pi]);
      if (plane < Math.min(...along) - 150 || plane > Math.max(...along) + 150) continue;
      slopes.push({ id: p.id, points: corners.map((c) => `${sx(c[ui])},${sy(c[vi])}`).join(' '), face: AXIS_I[p.normal] === pi });
      continue;
    }
    const h: Vec3 = p.normal === 'y' ? [p.size[0] / 2, p.thickness / 2, p.size[1] / 2] : p.normal === 'x' ? [p.thickness / 2, p.size[1] / 2, p.size[0] / 2] : [p.size[0] / 2, p.size[1] / 2, p.thickness / 2];
    const face = AXIS_I[p.normal] === pi;
    if (face ? Math.abs(p.center[pi] - plane) > 150 : plane < p.center[pi] - h[pi] - 150 || plane > p.center[pi] + h[pi] + 150) continue;
    const y1 = sy(p.center[vi] - h[vi]);
    const y2 = sy(p.center[vi] + h[vi]);
    sheets.push({ id: p.id, x: sx(p.center[ui] - h[ui]), y: Math.min(y1, y2), w: Math.max(2, 2 * h[ui] * k), h: Math.max(2, Math.abs(y2 - y1)), face });
  }
  for (const p of scene.plates) {
    const block = blockOf(p.id);
    if (!block || !own.has(block)) continue;
    const h: Vec3 = p.normal === 'y' ? [p.size[0] / 2, p.thickness / 2, p.size[1] / 2] : p.normal === 'x' ? [p.thickness / 2, p.size[1] / 2, p.size[0] / 2] : [p.size[0] / 2, p.size[1] / 2, p.thickness / 2];
    seenPlates.push({ id: p.id, x: sx(p.center[ui] - h[ui]), y: Math.min(sy(p.center[vi] - h[vi]), sy(p.center[vi] + h[vi])), w: 2 * h[ui] * k, h: Math.max(1.5, 2 * h[vi] * k) });
  }

  // Existing walls in this view: face on when the view looks at their face, cut across when it crosses them
  const walls: { id: string; x: number; y: number; w: number; h: number; face: boolean }[] = [];
  for (const wall of design.walls ?? []) {
    const box = wallBox(design, wall);
    const lo = (k: number) => box.center[k] - box.size[k] / 2;
    const hi = (k: number) => box.center[k] + box.size[k] / 2;
    if (plane < lo(pi) - 150 || plane > hi(pi) + 150) continue;
    const y1 = sy(lo(vi));
    const y2 = sy(hi(vi));
    walls.push({ id: wall.id, x: sx(lo(ui)), y: Math.min(y1, y2), w: Math.max(2, (hi(ui) - lo(ui)) * k), h: Math.max(2, Math.abs(y2 - y1)), face: box.size[pi] < Math.min(box.size[ui], box.size[vi]) });
  }
  const pickOf = (id: string): Selected => elementOf(design, id);
  // An infill shows with the two members it hangs on
  const rails: string[] = selected?.kind === 'infill' ? (design.infills.find((f) => f.id === selected.id)?.between ?? []) : [];
  const isSelected = (id: string) => selected !== null && (id.split('#')[0] === selected.id || blockOf(id) === selected.id || rails.includes(id.split('#')[0]));
  // While dragging, the piece is drawn where it would go: moved, or turned about its pivot
  const shift =
    spin && handles && pivot
      ? `rotate(${-spin.turn} ${handles[pivot].x} ${handles[pivot].y})`
      : drag
        ? `translate(${drag.u * k} ${up ? -drag.v * k : drag.v * k})`
        : undefined;
  const moved = (id: string) => (isSelected(id) ? shift : undefined);

  const uChainY = M.top + vMax * k + 24;
  const guessU = guesses(design, axes.u);
  const guessV = guesses(design, axes.v);
  const vChainX = 22;

  // Set on the wrapper too: Safari on the iPhone does not apply touch-action to an SVG element
  const touchAction = finger || moving || gestures.zoomed ? 'none' : 'pan-y';

  return (
    <div className="relative" style={{ touchAction }}>
    <svg
      ref={svgRef}
      viewBox={viewBoxOf(gestures.view, W, H)}
      className="plate block w-full select-none rounded-md bg-card"
      style={{ touchAction }}
      role="img"
      aria-label="רשת השרטוט"
      {...gestures.handlers}
    >
      {/* grid lines and their names */}
      {U.map((u, i) => (
        <g key={`u${i}`}>
          <line x1={sx(u)} x2={sx(u)} y1={M.top - 6} y2={M.top + vMax * k + 6} className="stroke-line" strokeWidth={z} strokeDasharray={`${4 * z} ${4 * z}`} />
          <text x={sx(u)} y={M.top - 12 * z} textAnchor="middle" fontSize={11 * z} className="fill-faint">
            {lineName(axes.u, i, grid)}
          </text>
        </g>
      ))}
      {V.map((v, j) => (
        <line key={`v${j}`} x1={M.left - 6} x2={M.left + uMax * k + 6} y1={sy(v)} y2={sy(v)} className="stroke-line" strokeWidth={z} strokeDasharray={`${4 * z} ${4 * z}`} />
      ))}

      {/* existing walls: hatched where seen face on, solid where cut across */}
      <defs>
        <pattern id="wall-hatch" width={8 * z} height={8 * z} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2={8 * z} className="stroke-faint" strokeWidth={1.2 * z} />
        </pattern>
      </defs>
      {walls.map((w) => (
        <g key={w.id} transform={moved(w.id)} onClick={() => onPick({ kind: 'wall', id: w.id })} className="cursor-pointer">
          <rect x={w.x} y={w.y} width={w.w} height={w.h} fill={w.face ? 'url(#wall-hatch)' : undefined} className={isSelected(w.id) ? 'fill-accent/30 stroke-accent' : w.face ? 'stroke-faint' : 'fill-faint stroke-faint'} strokeWidth={1.5 * z} fillOpacity={w.face ? 1 : 0.55} />
          {w.face && w.w > 40 * z && w.h > 20 * z && (
            <text x={w.x + w.w / 2} y={w.y + w.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize={11 * z} className="fill-muted" pointerEvents="none">
              קיר
            </text>
          )}
        </g>
      ))}

      {/* plates */}
      {slopes.map((p) => (
        <polygon
          key={p.id}
          points={p.points}
          transform={moved(p.id)}
          onClick={() => onPick(pickOf(p.id))}
          className={`cursor-pointer ${isSelected(p.id) ? 'fill-accent stroke-accent' : p.face ? 'fill-muted stroke-muted' : 'fill-ink stroke-ink'}`}
          fillOpacity={p.face ? 0.16 : 0.7}
          strokeWidth={p.face ? z : 4 * z}
          strokeLinejoin="round"
        />
      ))}
      {sheets.map((p) => (
        <rect
          key={p.id}
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          transform={moved(p.id)}
          onClick={() => onPick(pickOf(p.id))}
          className={`cursor-pointer ${isSelected(p.id) ? 'fill-accent stroke-accent' : p.face ? 'fill-muted stroke-muted' : 'fill-ink stroke-ink'}`}
          fillOpacity={p.face ? 0.16 : 0.7}
          strokeWidth={z}
        />
      ))}

      {/* members */}
      {inPlane.map(({ m, x1, y1, x2, y2, w }) => (
        <g key={m.id} transform={moved(m.id)} onClick={() => onPick(pickOf(m.id))} className="cursor-pointer">
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={Math.max(w, 18 * z)} />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            strokeWidth={w}
            className={isSelected(m.id) ? 'stroke-accent' : m.label === 'מילוי' ? 'stroke-muted' : 'stroke-ink'}
            strokeOpacity={isSelected(m.id) ? 1 : 0.85}
          />
        </g>
      ))}
      {/* blocks drawn in this view */}
      {seenPlates.map((p) => (
        <rect
          key={p.id}
          x={p.x}
          y={p.y}
          width={Math.max(1.5, p.w)}
          height={p.h}
          transform={moved(p.id)}
          onClick={() => onPick(pickOf(p.id))}
          className={`cursor-pointer ${isSelected(p.id) ? 'fill-accent' : 'fill-muted'}`}
          fillOpacity="0.5"
        />
      ))}
      {seen.map(({ m, points, w }) => (
        <g key={m.id} transform={moved(m.id)} onClick={() => onPick(pickOf(m.id))} className="cursor-pointer">
          <polyline points={points} fill="none" stroke="transparent" strokeWidth={Math.max(w, 16 * z)} />
          <polyline points={points} fill="none" strokeWidth={w} className={isSelected(m.id) ? 'stroke-accent' : 'stroke-ink'} strokeOpacity={isSelected(m.id) ? 1 : 0.7} />
        </g>
      ))}
      {seenEnds.map(({ m, x, y, w, h }) => (
        <rect key={m.id} x={x - w / 2} y={y - h / 2} width={w} height={h} transform={moved(m.id)} onClick={() => onPick(pickOf(m.id))} className={`cursor-pointer ${isSelected(m.id) ? 'fill-accent' : 'fill-ink'}`} fillOpacity="0.7" />
      ))}
      {crossing.map(({ m, x, y, w, h }) => (
        <rect
          key={m.id}
          x={x - w / 2}
          y={y - h / 2}
          width={w}
          height={h}
          transform={moved(m.id)}
          onClick={() => onPick(pickOf(m.id))}
          className={`cursor-pointer ${isSelected(m.id) ? 'fill-accent' : 'fill-ink'}`}
        />
      ))}

      {/* the pen's ink as it draws */}
      {ink.length > 1 && (
        <polyline
          points={ink.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          className="stroke-accent"
          strokeWidth={2.5 * z}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}

      {/* grid points */}
      {U.map((u, i) =>
        V.map((v, j) => {
          const n = nodeAt(i, j);
          const on = pending !== null && pending.join() === n.join();
          return (
            <g key={`n${i}-${j}`} onClick={() => onNode(n)} className="cursor-pointer">
              <circle cx={sx(u)} cy={sy(v)} r={22 * z} fill="transparent" data-node={n.join(',')} />
              <circle cx={sx(u)} cy={sy(v)} r={(on ? 7 : 5) * z} strokeWidth={1.5 * z} className={on ? 'fill-accent stroke-accent' : 'fill-card stroke-muted'} />
            </g>
          );
        }),
      )}

      {/* a member that can turn: the end it turns about (filled) and the round end to drag (open) */}
      {handles && pivot && (
        <g>
          <g pointerEvents="none">
            <circle cx={handles[pivot].x} cy={handles[pivot].y} r={6 * z} className="fill-accent stroke-card" strokeWidth={2 * z} />
            <g transform={shift}>
              <circle cx={handles[free].x} cy={handles[free].y} r={11 * z} className="fill-card stroke-accent" strokeWidth={3 * z} />
              <circle cx={handles[free].x} cy={handles[free].y} r={3 * z} className="fill-accent" />
            </g>
          </g>
          {/* a tap on an end makes it the one the member turns about */}
          {(['a', 'b'] as const).map((end) => (
            <circle key={end} cx={handles[end].x} cy={handles[end].y} r={22 * z} fill="transparent" onClick={() => onPivot(end)} className="cursor-pointer" data-end={end} />
          ))}
        </g>
      )}

      {/* measurements: tap to type a new one */}
      {grid[axes.u].map((s, i) => (
        <DimPill key={`du${i}`} x={(sx(U[i]) + sx(U[i + 1])) / 2} y={uChainY} x1={sx(U[i])} x2={sx(U[i + 1])} value={s} guess={guessU[i]} onTap={() => onDim(axes.u, i)} horizontal z={z} />
      ))}
      {grid[axes.v].map((s, j) => (
        <DimPill key={`dv${j}`} x={vChainX} y={(sy(V[j]) + sy(V[j + 1])) / 2} x1={sy(V[j])} x2={sy(V[j + 1])} value={s} guess={guessV[j]} onTap={() => onDim(axes.v, j)} z={z} />
      ))}
    </svg>
    {spin && (
      <p className="tnum pointer-events-none absolute start-2 top-2 rounded-md bg-ink px-2.5 py-1 text-[0.85rem] font-semibold text-white">
        {fmtAngle(spin.acute)} מעלות מהאופק
      </p>
    )}
    {drag && (drag.u !== 0 || drag.v !== 0) && (
      <p className="tnum pointer-events-none absolute start-2 top-2 rounded-md bg-ink px-2.5 py-1 text-[0.85rem] font-semibold text-white">
        {[
          drag.u !== 0 ? `${fmtNum(Math.abs(drag.u))} ${drag.u > 0 ? 'ימינה' : 'שמאלה'}` : '',
          drag.v !== 0 ? `${fmtNum(Math.abs(drag.v))} ${(drag.v > 0) === up ? 'למעלה' : 'למטה'}` : '',
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
    )}
    {gestures.zoomed && (
      <button
        type="button"
        onClick={gestures.fit}
        className="absolute end-2 top-2 flex min-h-10 items-center gap-1.5 rounded-md border border-line-strong bg-card px-3 text-[0.85rem] font-semibold shadow-sm"
      >
        <Icon name="shrink" size={16} />
        כל הרשת
      </button>
    )}
    </div>
  );
}

/** A measurement to tap: outlined when measured, filled while it is still a guess (drawn by eye) */
function DimPill({
  x,
  y,
  x1,
  x2,
  value,
  guess = false,
  onTap,
  horizontal = false,
  z = 1,
}: {
  x: number;
  y: number;
  x1: number;
  x2: number;
  value: number;
  guess?: boolean;
  onTap: () => void;
  horizontal?: boolean;
  z?: number;
}) {
  const label = fmtNum(value);
  const w = Math.max(30, label.length * 6.6 + 10) * z;
  const dash = guess ? `${3 * z} ${3 * z}` : undefined;
  return (
    <g onClick={onTap} className="cursor-pointer" aria-label={guess ? `${label}, משוער` : label}>
      {horizontal ? (
        <line x1={x1} x2={x2} y1={y} y2={y} className="stroke-faint" strokeWidth={z} strokeDasharray={dash} />
      ) : (
        <line x1={x + 18} x2={x + 18} y1={x1} y2={x2} className="stroke-faint" strokeWidth={z} strokeDasharray={dash} />
      )}
      <rect x={x - w / 2} y={y - 10 * z} width={w} height={20 * z} rx={10 * z} className={guess ? 'fill-accent stroke-accent' : 'fill-card stroke-accent'} strokeWidth={1.2 * z} />
      <text x={x} y={y + 4 * z} textAnchor="middle" fontSize={11 * z} fontWeight="600" className={guess ? 'fill-card' : 'fill-accent'}>
        {label}
      </text>
    </g>
  );
}

// ------------------------------------------------------------------------------------------- sheets

function NumberEditor({ value, onDone }: { value: number; onDone: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const num = Number(text.replace(/,/g, ''));
  const ok = Number.isFinite(num) && num > 0 && num <= 60_000;
  const bump = (d: number) => setText(String(Math.max(1, Math.round((ok ? num : value) + d))));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onDone(num);
      }}
      className="space-y-3"
    >
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => bump(-10)} dir="ltr" className="btn-secondary h-12 w-14 shrink-0 text-lg" aria-label="פחות 10">
          −10
        </button>
        <input
          className="field tnum h-12 flex-1 text-center text-xl font-semibold"
          inputMode="decimal"
          dir="ltr"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="מידה במ״מ"
          autoFocus
        />
        <button type="button" onClick={() => bump(10)} dir="ltr" className="btn-secondary h-12 w-14 shrink-0 text-lg" aria-label="עוד 10">
          +10
        </button>
      </div>
      <p className="text-center text-[0.85rem] text-muted">מ״מ, מקו לקו</p>
      <button type="submit" disabled={!ok} className="btn-primary disabled:opacity-50">
        עדכן
      </button>
    </form>
  );
}

function GridEditor({ design, onChange }: { design: Design; onChange: (d: Design) => void }) {
  return (
    <div className="space-y-5">
      {(['x', 'y', 'z'] as GridAxis[]).map((axis) => (
        <section key={axis}>
          <h3 className="mb-1.5 font-semibold">
            {AXIS_LABELS[axis]}
            <span className="font-normal text-muted"> ({axis === 'y' ? 'מהקרקע למעלה' : axis === 'x' ? 'משמאל לימין' : 'מאחור קדימה'})</span>
          </h3>
          <div className="flex flex-wrap gap-2">
            {design.grid[axis].map((s, i) => (
              <SpacingInput key={`${axis}${i}-${s}`} value={s} onCommit={(v) => onChange(setSpacing(design, axis, i, v))} />
            ))}
            <button type="button" onClick={() => onChange(addBay(design, axis))} className="btn-secondary h-11 px-3 text-[0.9rem]" aria-label={`הוסף שדה ל${AXIS_LABELS[axis]}`}>
              <Icon name="plus" size={18} />
            </button>
            {(axis === 'z' ? design.grid.z.length > 0 : design.grid[axis].length > 1) && (
              <button
                type="button"
                onClick={() => {
                  const { design: next, removed } = removeSpacing(design, axis, design.grid[axis].length - 1);
                  onChange(next);
                  if (removed) toast(removed === 1 ? 'הוסר חלק אחד שעמד רק במקטע האחרון' : `הוסרו ${removed} חלקים שעמדו רק במקטע האחרון`);
                }}
                className="btn-secondary h-11 px-3 text-[0.9rem]"
                aria-label={`מחק את המקטע האחרון מ${AXIS_LABELS[axis]}`}
              >
                <Icon name="trash" size={18} />
              </button>
            )}
          </div>
        </section>
      ))}
      <p className="text-[0.85rem] text-muted">כל מספר הוא מקטע: מרחק בין שני קווים, במ״מ. למחיקת מקטע מהאמצע נוגעים במידה שלו בשרטוט.</p>
    </div>
  );
}

function SpacingInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Number(text.replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0 && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <input
      className="field tnum h-11 w-24 text-center"
      inputMode="decimal"
      dir="ltr"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      aria-label="מרחק במ״מ"
    />
  );
}

export function ProfilePicker({ value, onChange }: { value: ProfileChoice; onChange: (c: ProfileChoice) => void }) {
  const [profile, setProfile] = useState<Profile>(value.profile);
  // Another size, one number per field: the phone's number pad has no "/"
  const fieldsFor = (p: Profile) => SIZE_FIELDS[p].map((_, i) => (p === value.profile ? String(value.size[i] ?? '') : ''));
  const [fields, setFields] = useState<string[]>(() => fieldsFor(value.profile));
  const typed = sizeFromFields(profile, fields);
  const example = COMMON_SIZES[profile][Math.min(2, COMMON_SIZES[profile].length - 1)] ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {PROFILES.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => {
              setProfile(p);
              setFields(fieldsFor(p));
            }}
            aria-pressed={profile === p}
            className={`min-h-10 rounded-md border px-3 text-[0.9rem] font-semibold ${profile === p ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card'}`}
          >
            {PROFILE_LABELS[p]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {COMMON_SIZES[profile].map((size) => (
          <button
            key={size.join()}
            type="button"
            onClick={() => onChange({ profile, size })}
            className={`tnum min-h-10 rounded-md border px-2.5 text-[0.9rem] ${
              value.profile === profile && sizeText(value.size) === sizeText(size) ? 'border-accent bg-accent-soft font-semibold' : 'border-line-strong bg-card'
            }`}
          >
            {sizeText(size)}
          </button>
        ))}
      </div>
      <div>
        <p className="mb-1 text-[0.85rem] text-muted">מידה אחרת, במ״מ</p>
        <div className="flex items-end gap-2">
          {SIZE_FIELDS[profile].map((name, i) => (
            <label key={`${profile}${i}`} className="block min-w-0 flex-1">
              <span className="mb-0.5 block text-[0.8rem] text-muted">{name}</span>
              <input
                className="field tnum w-full text-center"
                dir="ltr"
                inputMode="decimal"
                value={fields[i] ?? ''}
                onChange={(e) => setFields((f) => f.map((v, k) => (k === i ? e.target.value : v)))}
                placeholder={example[i] !== undefined ? String(example[i]) : ''}
                aria-label={`${PROFILE_LABELS[profile]}: ${name}`}
              />
            </label>
          ))}
          <button type="button" disabled={!typed} onClick={() => typed && onChange({ profile, size: typed })} className="btn-secondary px-4 disabled:opacity-40">
            בחר
          </button>
        </div>
      </div>
    </div>
  );
}

/** On top of a piece's sheet: move or turn it on the grid, and turn a member's section about its own axis */
/** "איך עושים?": floats at the end of a hint line and opens the builder's how-to */
function HelpLink({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="float-end ms-2 min-h-8 font-semibold text-accent underline underline-offset-4">
      איך עושים?
    </button>
  );
}

/** The angle of a moving member to the view's horizontal: typed, it turns the member there about its pivot */
function AngleRow({ deg, onSet }: { deg: number; onSet: (deg: number) => void }) {
  const [text, setText] = useState(fmtAngle(deg));
  const value = Number(text.replace(',', '.'));
  const ok = text.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= 180 && Math.abs(value - deg) >= 0.05;
  return (
    <form
      className="mt-2 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSet(value);
      }}
    >
      <label htmlFor="turn-angle" className="shrink-0 font-semibold">
        זווית
      </label>
      <input
        id="turn-angle"
        className="field tnum h-11 w-20 text-center font-semibold"
        inputMode="decimal"
        dir="ltr"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="זווית מהאופק, במעלות"
      />
      <span className="text-muted">מעלות מהאופק</span>
      <button type="submit" disabled={!ok} className="btn-secondary ms-auto min-h-11 px-4 disabled:opacity-50">
        קבע
      </button>
    </form>
  );
}

/** Degrees in a few figures: whole when near whole, else one decimal */
const fmtAngle = (deg: number) => (Math.abs(deg - Math.round(deg)) < 0.05 ? String(Math.round(deg)) : deg.toFixed(1));

function MoveRow({ onMove, onRoll, roll = 0 }: { onMove: () => void; onRoll?: () => void; roll?: number }) {
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      <button type="button" onClick={onMove} className="btn-secondary min-h-11 flex-1 px-3 text-[0.9rem]">
        <Icon name="expand" size={18} />
        הזזה וסיבוב
      </button>
      {onRoll && (
        <button type="button" onClick={onRoll} className="btn-secondary min-h-11 flex-1 px-3 text-[0.9rem]">
          <Icon name="rotate" size={18} />
          {roll ? `חתך מסובב ${roll} מעלות` : 'לסובב את החתך'}
        </button>
      )}
    </div>
  );
}

function MemberEditor({ design, id, length, onChange, onClose }: { design: Design; id: string; length: number; onChange: (d: Design) => void; onClose: () => void }) {
  const m = design.members.find((x) => x.id === id);
  const [label, setLabel] = useState(m?.label ?? '');
  const [fillWith, setFillWith] = useState<string>('');
  if (!m) return null;
  const vertical = m.a[0] === m.b[0] && m.a[2] === m.b[2];
  const onGround = vertical && Math.min(m.a[1], m.b[1]) === 0;
  // Infill partners: other members parallel to this one (same direction, different line)
  const dir = (n: typeof m) => [n.b[0] - n.a[0], n.b[1] - n.a[1], n.b[2] - n.a[2]].map(Math.sign).map(Math.abs).join();
  const partners = design.members.filter((o) => o.id !== m.id && dir(o) === dir(m));
  const describe = (o: typeof m) =>
    `${o.label ? `${o.label}, ` : ''}${xLineName(o.a[0])}${o.a[2] + 1}–${xLineName(o.b[0])}${o.b[2] + 1}, גובה ${fmtNum(gridLines(design.grid.y).at(Math.min(o.a[1], o.b[1])) ?? 0)}`;

  return (
    <div className="space-y-4">
      <p className="tnum text-muted">אורך חיתוך {fmtNum(length)} מ״מ</p>
      <label className="block">
        <span className="mb-1 block text-[0.85rem] text-muted">שם (לא חובה)</span>
        <input
          className="field"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => label !== (m.label ?? '') && onChange(updateMember(design, id, { label: label.trim() || undefined }))}
          placeholder="עמוד, קורה, משקוף..."
        />
      </label>
      <section>
        <h3 className="mb-1.5 text-[0.9rem] font-semibold">פרופיל</h3>
        <ProfilePicker value={{ profile: m.profile, size: m.size }} onChange={(c) => onChange(updateMember(design, id, { profile: c.profile, size: c.size }))} />
      </section>
      {onGround && (
        <section className="rounded-md border border-line p-3">
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span className="font-semibold">פלטת בסיס</span>
            <input
              type="checkbox"
              className="h-5 w-5 accent-[var(--color-accent)]"
              checked={Boolean(m.base)}
              onChange={(e) => onChange(updateMember(design, id, { base: e.target.checked ? { w: 200, d: 200, t: 10 } : null }))}
            />
          </label>
          {m.base && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['w', 'd', 't'] as const).map((key) => (
                <label key={key} className="block">
                  <span className="mb-1 block text-[0.8rem] text-muted">{key === 'w' ? 'רוחב' : key === 'd' ? 'עומק' : 'עובי'}</span>
                  <SpacingInput value={(m.base as NonNullable<typeof m.base>)[key]} onCommit={(v) => onChange(updateMember(design, id, { base: { ...(m.base as NonNullable<typeof m.base>), [key]: v } }))} />
                </label>
              ))}
            </div>
          )}
        </section>
      )}
      {partners.length > 0 && (
        <section className="rounded-md border border-line p-3">
          <h3 className="text-[0.9rem] font-semibold">מילוי בין החלק הזה לחלק מקביל</h3>
          <select className="field mt-2" value={fillWith} onChange={(e) => setFillWith(e.target.value)} aria-label="החלק השני">
            <option value="">בחר חלק מקביל...</option>
            {partners.map((o) => (
              <option key={o.id} value={o.id}>
                {describe(o)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!fillWith}
            onClick={() => {
              onChange(addInfill(design, [id, fillWith], { profile: 'square_bar', size: [16] }, 100).design);
              onClose();
              toast('נוסף מילוי. גע בו כדי לשנות פרופיל ומרווח');
            }}
            className="btn-secondary mt-2 w-full disabled:opacity-40"
          >
            הוסף מילוי
          </button>
        </section>
      )}
      <button
        type="button"
        onClick={() => {
          onChange(removeMember(design, id));
          onClose();
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-danger font-semibold text-danger"
      >
        <Icon name="trash" size={18} />
        מחק חלק
      </button>
    </div>
  );
}

function InfillEditor({ design, id, onChange, onClose }: { design: Design; id: string; onChange: (d: Design) => void; onClose: () => void }) {
  const f = design.infills.find((x) => x.id === id);
  if (!f) return null;
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="mb-1 block text-[0.85rem] text-muted">מרווח מקסימלי בין המוטות, מ״מ</span>
        <SpacingInput value={f.gap} onCommit={(v) => onChange(updateInfill(design, id, { gap: v }))} />
      </label>
      <section>
        <h3 className="mb-1.5 text-[0.9rem] font-semibold">פרופיל המילוי</h3>
        <ProfilePicker value={{ profile: f.profile, size: f.size }} onChange={(c) => onChange(updateInfill(design, id, { profile: c.profile, size: c.size }))} />
      </section>
      <button
        type="button"
        onClick={() => {
          onChange(removeInfill(design, id));
          onClose();
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-danger font-semibold text-danger"
      >
        <Icon name="trash" size={18} />
        מחק מילוי
      </button>
    </div>
  );
}

/** A block's numbers and profiles; what it works out to, and a warning when something looks off */
const THICKNESSES = [1.5, 2, 3, 4, 5, 6, 8, 10];
const FIT_LABELS: Record<PlateFit, string> = { face: 'על המסגרת', inside: 'בתוך המסגרת', center: 'על קווי הרשת' };
/** The two faces of a plate's frame, by the plane it lies in: +1 first */
const SIDE_LABELS: Record<GridAxis, [string, string]> = { z: ['מלפנים', 'מאחור'], x: ['מימין', 'משמאל'], y: ['מלמעלה', 'מלמטה'] };
/** Which way a level plate can rise (+Z faces the street, X runs left to right as seen from it) */
const SLOPE_CHOICES: [SlopeUp, string][] = [
  ['-z', 'עולה לאחור'],
  ['+z', 'עולה לפנים'],
  ['-x', 'עולה שמאלה'],
  ['+x', 'עולה ימינה'],
];

function PlateEditor({
  design,
  id,
  piece,
  onChange,
  onClose,
}: {
  design: Design;
  id: string;
  /** The plate as the layout has it (its real size), when it has one */
  piece: { size: [number, number]; thickness: number } | null;
  onChange: (d: Design) => void;
  onClose: () => void;
}) {
  const plate = design.plates.find((p) => p.id === id);
  const [label, setLabel] = useState(plate?.label ?? '');
  const report = useMemo(() => plateReport(design, id), [design, id]);
  if (!plate) return null;
  const axis = (['x', 'y', 'z'] as GridAxis[]).find((a) => plate.a[AXIS_I[a]] === plate.b[AXIS_I[a]]) ?? 'z';
  const set = (patch: Parameters<typeof updatePlate>[2]) => onChange(updatePlate(design, id, patch));
  const choice = (active: boolean) => `min-h-10 rounded-md border px-3 text-[0.9rem] font-semibold ${active ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card'}`;
  const sheet = plate.sheet ? sheetInfo(plate.sheet) : null;
  const tint = plate.sheet ? sheetTint(plate.sheet, plate.tint) : null;
  const slope = plate.slope;

  return (
    <div className="space-y-4">
      {piece && report.info.length > 0 && (
        <div className="tnum space-y-0.5">
          <p className="text-[0.95rem]">{report.info[0]}</p>
          {report.info.slice(1).map((line) => (
            <p key={line} className="text-[0.85rem] text-muted">
              {line}
            </p>
          ))}
        </div>
      )}
      {report.warn && <p className="rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">{report.warn}</p>}
      <div>
        <span className="mb-1 block text-[0.85rem] text-muted">חומר</span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => set({ sheet: undefined, tint: undefined })} aria-pressed={!sheet} className={choice(!sheet)}>
            פח
          </button>
          <button
            type="button"
            onClick={() => !sheet && set({ sheet: 'pc_trapeze', tint: sheetTint('pc_trapeze', null) })}
            aria-pressed={Boolean(sheet)}
            className={choice(Boolean(sheet))}
          >
            סנטף וקירוי
          </button>
        </div>
      </div>
      {sheet && plate.sheet ? (
        <>
          <div>
            <span className="mb-1 block text-[0.85rem] text-muted">סוג</span>
            <div className="grid gap-1.5">
              {SHEETS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => set({ sheet: s.key, tint: sheetTint(s.key, plate.tint) })}
                  aria-pressed={plate.sheet === s.key}
                  className={`min-h-11 rounded-md border px-3 py-1.5 text-start text-[0.9rem] ${plate.sheet === s.key ? 'border-ink bg-ink font-semibold text-white' : 'border-line-strong bg-card'}`}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[0.85rem] text-muted">גוון</span>
            <div className="flex flex-wrap gap-1.5">
              {sheet.tints.map((t) => (
                <button key={t} type="button" onClick={() => set({ tint: t })} aria-pressed={tint === t} className={choice(tint === t)}>
                  {TINTS[t].name}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <>
          <div>
            <span className="mb-1 block text-[0.85rem] text-muted">עובי, מ״מ</span>
            <div className="flex flex-wrap gap-1.5">
              {THICKNESSES.map((t) => (
                <button key={t} type="button" onClick={() => set({ thickness: t })} aria-pressed={plate.thickness === t} className={`tnum ${choice(plate.thickness === t)}`}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          <ParamRow
            key={`t-${plate.thickness}`}
            spec={{ key: 'thickness', label: 'עובי אחר', def: 3, min: 0.5, max: 50 }}
            value={plate.thickness}
            onChange={(t) => set({ thickness: t })}
          />
        </>
      )}
      {axis === 'y' && (
        <div>
          <span className="mb-1 block text-[0.85rem] text-muted">שיפוע (גג משופע)</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => set({ slope: undefined })} aria-pressed={!plate.slope} className={choice(!plate.slope)}>
              בלי
            </button>
            {SLOPE_CHOICES.map(([up, text]) => (
              <button
                key={up}
                type="button"
                onClick={() => set({ slope: { up, deg: plate.slope?.deg ?? 10 } })}
                aria-pressed={plate.slope?.up === up}
                className={choice(plate.slope?.up === up)}
              >
                {text}
              </button>
            ))}
          </div>
          {slope && (
            <ParamRow key={`deg-${slope.deg}`} spec={{ key: 'deg', label: 'זווית, מעלות', def: 10, min: 0.5, max: 60 }} value={slope.deg} onChange={(deg) => set({ slope: { up: slope.up, deg } })} />
          )}
          <button
            type="button"
            onClick={() => {
              const next = fitSlope(design, id);
              if (!next) return toast('לא מצאתי קורות משופעות או קורה גבוהה יותר בצד השני. מציבים את המשטח בגובה הצד הנמוך.');
              onChange(next);
              const fitted = next.plates.find((p) => p.id === id)?.slope;
              if (fitted) toast(`הונח על השלד, בשיפוע ${fmtNum(fitted.deg)} מעלות`);
            }}
            className="btn-secondary mt-2 w-full text-[0.9rem]"
          >
            להניח על השלד
          </button>
        </div>
      )}
      <div>
        <span className="mb-1 block text-[0.85rem] text-muted">איפה הוא יושב</span>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(FIT_LABELS) as PlateFit[]).map((f) => (
            <button key={f} type="button" onClick={() => set({ fit: f })} aria-pressed={plate.fit === f} className={choice(plate.fit === f)}>
              {FIT_LABELS[f]}
            </button>
          ))}
        </div>
      </div>
      {plate.fit === 'face' && (
        <div>
          <span className="mb-1 block text-[0.85rem] text-muted">על איזה צד של המסגרת</span>
          <div className="flex flex-wrap gap-1.5">
            {([1, -1] as const).map((side, i) => (
              <button key={side} type="button" onClick={() => set({ side })} aria-pressed={plate.side === side} className={choice(plate.side === side)}>
                {SIDE_LABELS[axis][i]}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="block">
        <span className="mb-1 block text-[0.85rem] text-muted">שם (לא חובה)</span>
        <input
          className="field"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => label !== (plate.label ?? '') && set({ label: label.trim() || undefined })}
          placeholder="דופן, רצפה, כיסוי..."
        />
      </label>
      <button
        type="button"
        onClick={() => {
          onChange(removePlate(design, id));
          onClose();
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-danger font-semibold text-danger"
      >
        <Icon name="trash" size={18} />
        {sheet ? 'מחק קירוי' : 'מחק פח'}
      </button>
    </div>
  );
}

const WALL_THICKNESS = [100, 150, 200, 250, 300];

/** An existing wall: how thick it is, and removing it */
function WallEditor({ design, id, onChange, onClose }: { design: Design; id: string; onChange: (d: Design) => void; onClose: () => void }) {
  const wall = design.walls?.find((w) => w.id === id);
  if (!wall) return null;
  const choice = (active: boolean) => `min-h-10 rounded-md border px-3 text-[0.9rem] font-semibold ${active ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card'}`;
  return (
    <div className="space-y-4">
      <p className="text-[0.9rem] text-muted">לא נכנס לחיתוך ולמחיר. חלקים שמגיעים אליו מעוגנים אליו בבדיקת החוזק.</p>
      <div>
        <span className="mb-1 block text-[0.85rem] text-muted">עובי הקיר, מ״מ</span>
        <div className="flex flex-wrap gap-1.5">
          {WALL_THICKNESS.map((t) => (
            <button key={t} type="button" onClick={() => onChange(updateWall(design, id, { thickness: t }))} aria-pressed={wall.thickness === t} className={`tnum ${choice(wall.thickness === t)}`}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          onChange(removeWall(design, id));
          onClose();
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-danger font-semibold text-danger"
      >
        <Icon name="trash" size={18} />
        מחק קיר
      </button>
    </div>
  );
}

function BlockEditor({ design, id, onChange, onClose }: { design: Design; id: string; onChange: (d: Design) => void; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const block = design.blocks.find((x) => x.id === id);
  const report = useMemo(() => blockReport(design, id), [design, id]);
  if (!block) return null;
  const spec = BLOCKS[block.kind];
  const read = (key: string) => blockParam(block, key);
  const setParam = (key: string, value: number) => onChange(updateBlock(design, id, { params: { [key]: value } }));
  const shown = (p: { hidden?: boolean; when?: (r: (k: string) => number) => boolean }) => !p.hidden && (!p.when || p.when(read));

  return (
    <div className="space-y-4">
      {report.info.length > 0 && (
        <div className="tnum text-[0.95rem]">
          {report.info.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {report.warn && <p className="rounded-md bg-accent-soft px-3 py-2 text-[0.9rem]">{report.warn}</p>}

      {spec.params.filter(shown).map((p) => (
        <ParamRow key={`${p.key}-${read(p.key)}`} spec={p} value={read(p.key)} onChange={(v) => setParam(p.key, v)} />
      ))}

      <section className="space-y-2">
        {spec.roles.filter(shown).map((r) => {
          const c = blockProfile(block, r.key);
          return (
            <div key={r.key} className="rounded-md border border-line">
              <button
                type="button"
                onClick={() => setOpen(open === r.key ? null : r.key)}
                aria-expanded={open === r.key}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-start"
              >
                <span className="text-[0.9rem] text-muted">{r.label}</span>
                <span className="font-semibold">{sectionName(c.profile, c.size, design.material)}</span>
              </button>
              {open === r.key && (
                <div className="border-t border-line p-3">
                  <ProfilePicker
                    value={c}
                    onChange={(next) => {
                      onChange(updateBlock(design, id, { profiles: { [r.key]: next } }));
                      setOpen(null);
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </section>

      <button
        type="button"
        onClick={() => {
          onChange(removeBlock(design, id));
          onClose();
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-danger font-semibold text-danger"
      >
        <Icon name="trash" size={18} />
        מחק {spec.label}
      </button>
    </div>
  );
}

function ParamRow({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  if (spec.options) {
    return (
      <div>
        <span className="mb-1 block text-[0.85rem] text-muted">{spec.label}</span>
        <div className="flex flex-wrap gap-1.5">
          {spec.options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => onChange(o.value)}
              aria-pressed={value === o.value}
              className={`min-h-10 rounded-md border px-3 text-[0.9rem] font-semibold ${value === o.value ? 'border-ink bg-ink text-white' : 'border-line-strong bg-card'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const commit = () => {
    const n = Number(text.replace(/,/g, ''));
    const ok = Number.isFinite(n) && n >= (spec.min ?? 1) && n <= (spec.max ?? 60_000);
    if (ok && n !== value) onChange(n);
    else {
      if (!ok) toast(`בין ${fmtNum(spec.min ?? 1)} ל־${fmtNum(spec.max ?? 60_000)} מ״מ`);
      setText(String(value));
    }
  };
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="text-[0.9rem]">{spec.label}</span>
      <span className="flex items-center gap-1.5">
        <input
          className="field tnum h-11 w-24 text-center"
          inputMode="decimal"
          dir="ltr"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="text-[0.85rem] text-muted">מ״מ</span>
      </span>
    </label>
  );
}
