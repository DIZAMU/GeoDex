import type { TFunction } from "i18next";
import { XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import type { HistoricalEntity } from "@/data/types";
import { relatedEmpires } from "@/engine/empires";
import { MIXED, parseFocus, parseLength, parseMore } from "@/engine/focus";
import type { InputSetting } from "@/engine/types";
import { isLocale } from "@/i18n/locales";
import { GlobeMap } from "@/map/GlobeMap";
import { type MapFocus, type MapHighlight, WorldMap } from "@/map/WorldMap";
import { Button } from "@/ui/button";
import { useFocusOnMount } from "@/ui/focus";
import { Loader } from "@/ui/loader";
import { useStudyContext } from "../study/context";
import { learnerLevels } from "../study/levels";
import { confusionScoresFor, scopedCountries } from "../study/plan";
import { computeProgress } from "../study/progress";
import {
  checkChoice,
  checkPin,
  checkTaps,
  checkTyped,
  featureView,
  type MapView,
  outlineView,
  type Question,
  type StudyContext,
  scopedMembers,
} from "../study/questions";
import { type Learner, useLearner } from "../study/useLearner";
import { ExplanationView } from "./ExplanationView";
import {
  ChoiceAnswer,
  CityCard,
  CountryCard,
  FeatureCard,
  FlagAnswer,
  formatPeriod,
  GroupCard,
  HistoryCard,
  LandmarkCard,
  ListAnswer,
  nameOf,
  OutlineCaption,
  PromptText,
  StatusLine,
  TapAnswer,
  TypedAnswer,
  useSessionKeys,
} from "./parts";
import { SessionSummary, SummarySkeleton } from "./SessionSummary";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { CountdownRing, ProgressBar, StudyLayout } from "./StudyLayout";
import { useCountdown } from "./useCountdown";
import { type SessionKind, type SessionView, useDailySession } from "./useDailySession";

const INPUTS: readonly InputSetting[] = ["auto", "mc", "typing"];
const EMPTY: ReadonlySet<string> = new Set();
/** The ids in a highlight field, which may be one id, a list or nothing. */
function idList(ids: string | readonly string[] | null | undefined): string[] {
  if (!ids) return [];
  return typeof ids === "string" ? [ids] : [...ids];
}

/**
 * A card for the turning globe: its question shows the whole world, marks nothing on it and
 * is answered in the panel (not on the map, with a pin, a feature or taps), and is not a
 * history card with outlines.
 */
function usesGlobe(q: Question, prompt: { focus: MapFocus; highlight: MapHighlight }): boolean {
  const kind = q.answer.kind;
  if (kind === "map" || kind === "pin" || kind === "feature" || kind === "taps") return false;
  if (q.historyId) return false;
  return prompt.focus.kind === "world" && nothingMarked(prompt.highlight);
}

/** True when a map view marks nothing: no target, selection, label, shading or point. */
function nothingMarked(h: MapHighlight): boolean {
  return Object.values(h).every(
    (v) =>
      v === undefined ||
      v === null ||
      (typeof v === "string" ? v === "" : "size" in v ? v.size === 0 : v.length === 0),
  );
}

/** Degrees a second the globe turns behind a question that does not use the map. */
const PROMPT_SPIN = 8;
/** How long the results skeleton shows after the last answer: long enough to read as a step. */
const SUMMARY_DELAY_MS = 450;

export function SessionScreen() {
  const learner = useLearner();
  const [params] = useSearchParams();
  const { key } = useLocation();
  const requested = params.get("input");
  const input = INPUTS.includes(requested as InputSetting)
    ? (requested as InputSetting)
    : (learner?.device.lastInputMode ?? "auto");
  if (!learner) return <Loader />;
  // "Keep going" (?more=10) studies that many new cards past today's allowance, and
  // ?reviews=10 that many due reviews past today's review limit.
  const more = parseMore(params.get("more"));
  const reviews = parseMore(params.get("reviews"));
  const kind: SessionKind = reviews
    ? { kind: "daily", length: reviews, focus: MIXED, extraReviews: reviews }
    : more
      ? { kind: "daily", length: more, focus: MIXED, extraNew: more }
      : {
          kind: "daily",
          // The picker always sends a length; a bare /session link runs all of today's plan.
          length: params.has("length")
            ? parseLength(params.get("length"))
            : Number.POSITIVE_INFINITY,
          focus: parseFocus(params.get("focus")),
        };
  // Keyed by navigation, so "another round" starts a fresh session on the same route.
  return <Session key={key} learner={learner} input={input} kind={kind} />;
}

export function Session({
  learner,
  input,
  kind,
}: {
  learner: Learner;
  input: InputSetting;
  kind?: SessionKind;
}) {
  const { t, i18n } = useTranslation();
  const locale = isLocale(i18n.language) ? i18n.language : "en";
  const navigate = useNavigate();
  const number = new Intl.NumberFormat(locale);
  // Confusion scores are fixed for the session, like the queue.
  const [scores] = useState(() => confusionScoresFor(learner.world, learner.events, Date.now()));
  const scoped = useMemo(
    () => scopedCountries(learner.world, learner.settings),
    [learner.world, learner.settings],
  );
  const selectable = useMemo(() => new Set(scoped.map((c) => c.id)), [scoped]);
  const ctx = useStudyContext(learner.world, locale, scores, learner.content, selectable);
  const s = useDailySession(learner, ctx, input, locale, kind);
  // Achievements held at the start, so the summary can show what this session added.
  const [held] = useState(
    () => new Set(computeProgress(learner, Date.now()).achievements.map((a) => a.id)),
  );
  // Levels and XP at the start, so the summary can celebrate what this session moved.
  const [before] = useState(() => {
    const l = learnerLevels(learner, Date.now());
    return { level: l.overall.level, xp: l.xp.xp, xpLevel: l.xp.level, rank: l.xp.rank };
  });
  // When the session started, so the summary can list what slipped in it.
  const [startedAt] = useState(() => Date.now());
  const [help, setHelp] = useState(false);
  const countdownSeconds = learner.settings.countdownSeconds;
  const view = s.view;

  const timeLeft = useCountdown(
    view?.kind === "prompt" ? countdownSeconds : 0,
    view?.kind === "prompt" ? view.question.cardId : null,
    () => s.answer({ correct: false, typo: false, chosenId: null }, { timedOut: true }),
  );

  // Tap answers: the countries picked so far for the current card.
  const [taps, setTaps] = useState<{ cardId: string; ids: ReadonlySet<string> }>({
    cardId: "",
    ids: new Set(),
  });
  const tapQuestion =
    view?.kind === "prompt" && view.question.answer.kind === "taps" ? view.question : null;
  const picked = tapQuestion && taps.cardId === tapQuestion.cardId ? taps.ids : EMPTY;
  const toggleTap = (id: string) => {
    if (!tapQuestion) return;
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setTaps({ cardId: tapQuestion.cardId, ids: next });
  };
  const submitTaps = () => {
    if (tapQuestion && picked.size > 0) s.answer(checkTaps(tapQuestion, picked));
  };

  const options =
    view?.kind === "prompt" &&
    (view.question.answer.kind === "choice" || view.question.answer.kind === "flags")
      ? view.question.answer.options
      : [];

  useSessionKeys({
    choose: (index) => {
      const option = options[index];
      if (option && view?.kind === "prompt") s.answer(checkChoice(view.question, option.id));
    },
    proceed:
      view?.kind === "feedback"
        ? () => void s.proceed()
        : view?.kind === "intro"
          ? s.startPrompt
          : tapQuestion
            ? submitTaps
            : undefined,
    hint: view?.kind === "prompt" && view.question.answer.kind === "typed" ? s.showHint : undefined,
    notHelpful: view?.kind === "feedback" ? () => void s.notHelpful() : undefined,
    end: () => void s.end(),
    help: () => setHelp(true),
  });

  const allFeatures = useMemo(
    () => new Set(learner.world.physical.map((f) => f.id)),
    [learner.world.physical],
  );
  const labelFor = useCallback(
    (id: string) => nameOf(learner.world, id, locale),
    [learner.world, locale],
  );

  useEffect(() => {
    if (view?.kind === "done" && view.reviewed === 0) navigate("/", { viewTransition: true });
  }, [view, navigate]);

  // After the last answer, a short skeleton of the results before they appear, so the end of
  // a session reads as a step of its own. Reduced motion skips it.
  const finished = view?.kind === "done";
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (!finished) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const id = window.setTimeout(() => setRevealed(true), reduced ? 0 : SUMMARY_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [finished]);

  if (!view || !s.ctx) return <Loader />;
  if (view.kind === "done") {
    if (!revealed) return <SummarySkeleton />;
    return (
      <SessionSummary
        learner={learner}
        reviewed={view.reviewed}
        correct={view.correct}
        results={view.results}
        held={held}
        before={before}
        startedAt={startedAt}
        drill={kind?.kind === "drill"}
        again={
          kind?.kind === "daily" && Number.isFinite(kind.length)
            ? { length: kind.length, focus: kind.focus }
            : null
        }
      />
    );
  }

  const { focus, highlight, animate, padding } = mapState(view, learner, locale, s.ctx, picked);
  const home = learner.settings.homeCountry
    ? learner.world.byId.get(learner.settings.homeCountry)
    : undefined;
  // Whether this card shows the turning globe, decided from its question as it is asked, so
  // the globe stays on screen for the answer instead of giving way to the flat map.
  const onGlobe =
    (view.kind === "prompt" || view.kind === "feedback") &&
    usesGlobe(
      view.question,
      mapState(
        { kind: "prompt", item: view.item, question: view.question, hint: false },
        learner,
        locale,
        s.ctx,
        EMPTY,
      ),
    );
  // On the answer, the globe turns to what the flat map would have shown.
  const answerGlobe =
    onGlobe && view.kind === "feedback"
      ? (() => {
          const target = idList(highlight.target);
          return {
            focus: target.length > 0 ? target : [view.question.countryId],
            answer: new Set(target.length > 0 ? target : [view.question.countryId]),
            wrong: new Set(idList(highlight.chosen)),
            points: highlight.points,
          };
        })()
      : null;
  const outlines = historyOutlines(view, learner);
  const past = view.question.historyId
    ? learner.world.historyById.get(view.question.historyId)
    : undefined;
  const mapSelectable =
    view.kind === "prompt" && view.question.answer.kind === "map"
      ? view.question.answer.selectable
        ? new Set(view.question.answer.selectable)
        : selectable
      : tapQuestion
        ? selectable
        : undefined;

  return (
    <>
      <StudyLayout
        top={
          <div className="flex items-center gap-2 pr-2">
            <div className="flex-1">
              <ProgressBar
                // An answer on screen counts as done: it is stored when the learner continues,
                // but the bar should be full on the last question's feedback, not one short.
                done={s.reviewed + (view.kind === "feedback" ? 1 : 0)}
                total={s.total}
                label={t("session.positionLabel", {
                  n: Math.min(s.total, s.reviewed + 1),
                  total: s.total,
                })}
                text={t("session.position", {
                  n: number.format(Math.min(s.total, s.reviewed + 1)),
                  total: number.format(s.total),
                })}
              />
            </div>
            {timeLeft !== null ? (
              <CountdownRing
                left={timeLeft}
                total={countdownSeconds}
                label={t("session.countdown", { count: timeLeft })}
              />
            ) : null}
            <Button variant="ghost" onClick={() => void s.end()}>
              <XIcon aria-hidden />
              {t("session.end")}
            </Button>
          </div>
        }
        map={
          // A question that shows the whole world, marks nothing on it and is answered in the
          // panel has nothing to point at on the map: a slowly turning globe stands in for the
          // zoomed-out flat map. "Which ocean is this?" marks the ocean, so it keeps the map.
          // The same globe stays for the answer: it turns the shorter way to the place and
          // zooms in, with the answer filled and a wrong pick marked.
          onGlobe && (view.kind === "prompt" || view.kind === "feedback") ? (
            <div
              key={view.item.cardId}
              className="h-full w-full bg-background"
              data-testid="session-globe"
              data-phase={view.kind}
            >
              <GlobeMap
                countries={scoped}
                topology={learner.world.topology}
                labelFor={labelFor}
                ariaLabel={t("map.label")}
                initialCenter={home?.centroid}
                autoRotate={view.kind === "prompt" ? PROMPT_SPIN : undefined}
                focusIds={answerGlobe?.focus}
                answer={answerGlobe?.answer}
                wrong={answerGlobe?.wrong}
                points={answerGlobe?.points}
                decorative
              />
            </div>
          ) : (
            <WorldMap
              countries={scoped}
              topology={learner.world.topology}
              focus={focus}
              highlight={highlight}
              selectable={mapSelectable}
              onSelect={(id) =>
                tapQuestion
                  ? toggleTap(id)
                  : view.kind === "prompt" && s.answer(checkChoice(view.question, id))
              }
              onPin={
                view.kind === "prompt" && view.question.answer.kind === "pin"
                  ? (at) => s.answer(checkPin(view.question, at))
                  : undefined
              }
              labelFor={labelFor}
              physical={view.question.featureId ? learner.world.physical : undefined}
              selectableFeatures={
                view.kind === "prompt" && view.question.answer.kind === "feature"
                  ? allFeatures
                  : undefined
              }
              history={outlines}
              caption={
                past && outlines?.some((e) => e.id === past.id) ? (
                  <OutlineCaption entity={past} />
                ) : undefined
              }
              ariaLabel={t("map.label")}
              animate={animate}
              padding={padding}
            />
          )
        }
        panel={
          // Each new step rises in; the key restarts the entrance.
          <div key={`${view.kind}:${view.item.cardId}`} className="enter">
            <Panel
              view={view}
              ctx={s.ctx}
              session={s}
              learner={learner}
              locale={locale}
              tapCount={picked.size}
              onCheckTaps={submitTaps}
              picked={picked}
              onToggleTap={toggleTap}
            />
          </div>
        }
      />
      <ShortcutsDialog open={help} onOpenChange={setHelp} />
    </>
  );
}

function Panel({
  view,
  ctx,
  session: s,
  learner,
  locale,
  tapCount,
  onCheckTaps,
  picked,
  onToggleTap,
}: {
  view: Exclude<SessionView, { kind: "done" }>;
  ctx: StudyContext;
  session: ReturnType<typeof useDailySession>;
  learner: Learner;
  locale: "en" | "nb";
  tapCount: number;
  onCheckTaps: () => void;
  picked: ReadonlySet<string>;
  onToggleTap: (id: string) => void;
}) {
  const { t } = useTranslation();
  const focusOnMount = useFocusOnMount<HTMLButtonElement>();
  // Physical cards may border no country in scope (the Southern Ocean). Their panel never
  // shows country details, so any country stands in to keep the shared code simple.
  const country =
    learner.world.byId.get(view.question.countryId) ??
    (view.question.featureId || view.question.historyId ? learner.world.countries[0] : undefined);
  if (!country) return null;
  const past = view.question.historyId
    ? learner.world.historyById.get(view.question.historyId)
    : undefined;
  const city = learner.world.cityById.get(view.question.entityId);
  const landmark = learner.world.landmarkById.get(view.question.entityId);
  const physical = view.question.featureId
    ? learner.world.physicalById.get(view.question.featureId)
    : undefined;
  const group = view.question.groupId
    ? learner.world.groupById.get(view.question.groupId)
    : undefined;

  if (view.kind === "intro") {
    return (
      <div className="flex flex-col gap-6" data-testid="intro">
        <p className="text-sm text-muted-foreground">{t("intro.label")}</p>
        <CountryCard country={country} locale={locale} />
        <ExplanationView explanation={view.explanation} />
        <Button size="lg" className="self-start" onClick={s.startPrompt} ref={focusOnMount}>
          {t("intro.continue")}
        </Button>
      </div>
    );
  }

  const q = view.question;
  if (view.kind === "prompt") {
    const answer = q.answer;
    const hintText = (() => {
      if (!view.hint) return null;
      // The name being asked for: the empire or former state itself for history cards, the
      // asked-for country (not the card's stand-in) for country answers.
      const target =
        q.answerKind === "history"
          ? (past?.names[locale] ?? "")
          : q.answerKind === "group"
            ? (group?.names[locale] ?? "")
            : q.answerKind === "landmark"
              ? (landmark?.names[locale] ?? "")
              : q.answerKind === "feature"
                ? (physical?.names[locale] ?? "")
                : q.answerKind === "capital"
                  ? (country.capitals.find((c) => c.roles.includes("primary"))?.names[locale] ?? "")
                  : q.answerKind === "currency"
                    ? (country.currencies[0]?.names[locale] ?? "")
                    : q.answerKind === "language"
                      ? (country.officialLanguages[0]?.names[locale] ?? "")
                      : (learner.world.byId.get(q.correctIds[0] ?? "")?.names[locale] ??
                        country.names[locale]);
      return hintFor(target, locale, t);
    })();
    return (
      <div className="flex flex-col gap-4 lg:gap-6">
        <PromptText question={q} world={learner.world} locale={locale} />
        {answer.kind === "choice" ? (
          <ChoiceAnswer options={answer.options} onPick={(id) => s.answer(checkChoice(q, id))} />
        ) : answer.kind === "flags" ? (
          <FlagAnswer options={answer.options} onPick={(id) => s.answer(checkChoice(q, id))} />
        ) : answer.kind === "taps" ? (
          <>
            <TapAnswer
              count={tapCount}
              onCheck={onCheckTaps}
              onGiveUp={() =>
                s.answer({ correct: false, typo: false, chosenId: null }, { gaveUp: true })
              }
            />
            <ListAnswer
              options={listOptions(answer.view, learner, ctx, locale)}
              onPick={onToggleTap}
              picked={picked}
            />
          </>
        ) : answer.kind === "typed" ? (
          <TypedAnswer
            key={q.cardId}
            onSubmit={(text) => s.answer(checkTyped(q, ctx.indexes, text))}
            hint={hintText}
            onHint={s.showHint}
            onGiveUp={() =>
              s.answer({ correct: false, typo: false, chosenId: null }, { gaveUp: true })
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-muted-foreground">
              {answer.kind === "pin"
                ? landmark
                  ? t("answer.pinHelpLandmark")
                  : t("answer.pinHelp")
                : answer.kind === "feature"
                  ? t("answer.featureHelp")
                  : t("answer.mapHelp")}
            </p>
            <Button
              variant="outline"
              data-testid="give-up"
              className="self-start"
              onClick={() =>
                s.answer({ correct: false, typo: false, chosenId: null }, { gaveUp: true })
              }
            >
              {t("answer.giveUp")}
            </Button>
            {answer.kind === "feature" ? (
              <ListAnswer
                options={learner.world.physical
                  .map((f) => ({ id: f.id, label: f.names[locale] }))
                  .sort((a, b) => a.label.localeCompare(b.label, locale))}
                onPick={(id) => s.answer(checkChoice(q, id))}
              />
            ) : answer.kind === "pin" ? (
              <ListAnswer
                options={listOptions(answer.view, learner, ctx, locale)}
                onPick={(id) => {
                  // Naming the right country counts as a pin on the place itself; any other
                  // country as a pin on its center.
                  const at =
                    id === q.countryId
                      ? answer.target
                      : (learner.world.byId.get(id)?.centroid ?? answer.target);
                  s.answer(checkPin(q, [at[0], at[1]]));
                }}
              />
            ) : answer.kind === "map" ? (
              <ListAnswer
                options={(answer.selectable
                  ? answer.selectable.map((id) => ({
                      id,
                      label: nameOf(learner.world, id, locale),
                    }))
                  : listOptions(answer.view, learner, ctx, locale)
                ).sort((a, b) => a.label.localeCompare(b.label, locale))}
                onPick={(id) => s.answer(checkChoice(q, id))}
              />
            ) : null}
          </div>
        )}
      </div>
    );
  }

  // Feedback: the answer, then the explanation for its moment.
  const o = view.outcome;
  if (group)
    return <GroupFeedback view={view} ctx={ctx} session={s} learner={learner} locale={locale} />;
  const chosenCountry = !o.correct && o.chosenId ? learner.world.byId.get(o.chosenId) : undefined;
  const chosenPast = o.chosenId ? learner.world.historyById.get(o.chosenId) : undefined;
  const chosenLabel =
    q.answerKind === "era" && chosenPast && chosenPast.kind === "empire"
      ? formatPeriod(chosenPast.period, t)
      : (chosenPast?.names[locale] ??
        chosenCountry?.names[locale] ??
        (o.chosenId
          ? (learner.world.countries.flatMap((c) => c.capitals).find((c) => c.id === o.chosenId)
              ?.names[locale] ??
            learner.world.cityById.get(o.chosenId)?.names[locale] ??
            learner.world.landmarkById.get(o.chosenId)?.names[locale] ??
            learner.world.physicalById.get(o.chosenId)?.names[locale] ??
            learner.world.languageNames[o.chosenId]?.[locale] ??
            learner.world.countries.flatMap((c) => c.currencies).find((c) => c.code === o.chosenId)
              ?.names[locale] ??
            null)
          : null));
  // Wrong picks of a country or capital are described by the moment template instead.
  const pickedPlace =
    !!o.chosenId &&
    (learner.world.byId.has(o.chosenId) ||
      learner.world.countries.some((c) => c.capitals.some((cap) => cap.id === o.chosenId)));
  return (
    <div className="flex flex-col gap-5" data-testid="feedback">
      <StatusLine correct={o.correct} />
      {o.timedOut ? <p>{t("feedback.timeUp")}</p> : o.gaveUp ? <p>{t("feedback.gaveUp")}</p> : null}
      {!o.correct && chosenLabel && !pickedPlace ? (
        <p>{t("feedback.youPicked", { name: chosenLabel })}</p>
      ) : null}
      {o.correct && o.typo && o.matched ? (
        <p>{t("feedback.spelling", { name: o.matched })}</p>
      ) : null}
      {past ? (
        <HistoryCard entity={past} world={learner.world} locale={locale} />
      ) : physical ? (
        <FeatureCard feature={physical} world={learner.world} locale={locale} />
      ) : landmark ? (
        <LandmarkCard
          landmark={landmark}
          country={country}
          locale={locale}
          distanceKm={o.distanceKm}
        />
      ) : city && q.type !== "contrast" ? (
        <CityCard city={city} country={country} locale={locale} distanceKm={o.distanceKm} />
      ) : (
        <CountryCard country={country} locale={locale} />
      )}
      {q.answerKind === "currency" ? (
        <p>
          {t("feedback.currency")}:{" "}
          {country.currencies.map((c) => `${c.names[locale]} (${c.code})`).join(", ")}
        </p>
      ) : null}
      {q.answerKind === "language" ? (
        <p>
          {t("feedback.languages")}:{" "}
          {country.officialLanguages.map((l) => l.names[locale]).join(", ")}
        </p>
      ) : null}
      <ExplanationView
        cardId={q.cardId}
        explanation={view.explanation}
        hidden={view.hidden}
        onNotHelpful={(id) => void s.notHelpful(id)}
      />
      <Button
        size="lg"
        className="self-start"
        onClick={() => void s.proceed()}
        ref={focusOnMount}
        data-testid="continue"
        data-last={s.last || undefined}
      >
        {s.last ? t("feedback.finish") : t("feedback.continue")}
      </Button>
    </div>
  );
}

/** A group's members and disputed members for a question, as studied. */
function groupMembers(q: Question, ctx: StudyContext | null) {
  if (q.answer.kind === "taps") return { members: q.answer.members, sometimes: q.answer.sometimes };
  return ctx && q.groupId ? scopedMembers(ctx, q.groupId) : { members: [], sometimes: [] };
}

function GroupFeedback({
  view,
  ctx,
  session: s,
  learner,
  locale,
}: {
  view: Extract<SessionView, { kind: "feedback" }>;
  ctx: StudyContext;
  session: ReturnType<typeof useDailySession>;
  learner: Learner;
  locale: "en" | "nb";
}) {
  const { t } = useTranslation();
  const focusOnMount = useFocusOnMount<HTMLButtonElement>();
  const q = view.question;
  const o = view.outcome;
  const group = q.groupId ? learner.world.groupById.get(q.groupId) : undefined;
  if (!group) return null;
  const { members, sometimes } = groupMembers(q, ctx);
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const names = (ids: readonly string[]) =>
    list.format(ids.map((id) => nameOf(learner.world, id, locale)));
  const picked =
    !o.correct && o.chosenId
      ? (learner.world.groupById.get(o.chosenId)?.names[locale] ??
        learner.world.byId.get(o.chosenId)?.names[locale])
      : undefined;
  return (
    <div className="flex flex-col gap-5" data-testid="feedback">
      <StatusLine correct={o.correct} />
      {o.timedOut ? <p>{t("feedback.timeUp")}</p> : o.gaveUp ? <p>{t("feedback.gaveUp")}</p> : null}
      {o.taps && o.taps.missed.length > 0 ? (
        <p data-testid="taps-missed">{t("feedback.missed", { names: names(o.taps.missed) })}</p>
      ) : null}
      {o.taps && o.taps.wrong.length > 0 ? (
        <p data-testid="taps-wrong">{t("feedback.notInGroup", { names: names(o.taps.wrong) })}</p>
      ) : null}
      {!o.taps && picked ? <p>{t("feedback.youPicked", { name: picked })}</p> : null}
      {o.correct && o.typo && o.matched ? (
        <p>{t("feedback.spelling", { name: o.matched })}</p>
      ) : null}
      <GroupCard
        group={group}
        members={members}
        sometimes={sometimes}
        world={learner.world}
        locale={locale}
      />
      {q.type === "group_to_map" && sometimes.length > 0 ? (
        <p className="text-sm text-muted-foreground">{t("group.sometimesNote")}</p>
      ) : null}
      <Button
        size="lg"
        className="self-start"
        onClick={() => void s.proceed()}
        ref={focusOnMount}
        data-testid="continue"
        data-last={s.last || undefined}
      >
        {s.last ? t("feedback.finish") : t("feedback.continue")}
      </Button>
    </div>
  );
}

/** Countries in a map view, by name, for the list alternative to map answers. */
function listOptions(
  view: MapView,
  learner: Learner,
  ctx: StudyContext,
  locale: "en" | "nb",
): { id: string; label: string }[] {
  const inScope = (id: string) => !ctx.scope || ctx.scope.has(id);
  const ids =
    view.kind === "countries"
      ? view.ids.filter(inScope)
      : learner.world.countries.filter((c) => inScope(c.id)).map((c) => c.id);
  return ids
    .map((id) => ({ id, label: nameOf(learner.world, id, locale) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
}

function mapState(
  view: Exclude<SessionView, { kind: "done" }>,
  learner: Learner,
  locale: "en" | "nb",
  ctx: StudyContext | null,
  picked: ReadonlySet<string>,
): { focus: MapFocus; highlight: MapHighlight; animate: boolean; padding?: number } {
  const q0 = view.question;
  if (q0.groupId) return groupMapState(view, learner, ctx, picked);
  if (q0.featureId) return featureMapState(view, learner, ctx);
  if (q0.historyId) return historyMapState(view, learner);
  const id = q0.countryId;
  const country = learner.world.byId.get(id);
  const neighbors = country?.neighbors.slice(0, 6) ?? [];
  const city = learner.world.cityById.get(q0.entityId);
  const landmark = learner.world.landmarkById.get(q0.entityId);
  if (view.kind === "intro") {
    return {
      focus: { kind: "countries", ids: [id, ...neighbors] },
      highlight: { target: id, labels: [id, ...neighbors] },
      animate: true,
    };
  }
  if (view.kind === "prompt") {
    const q = view.question;
    if (q.prompt.kind === "map") {
      const v = q.prompt.view;
      return {
        focus: v,
        highlight: { selected: id },
        animate: true,
      };
    }
    if (q.answer.kind === "pin") {
      const v = q.answer.view;
      return {
        focus: v,
        highlight: {},
        animate: true,
      };
    }
    if (q.answer.kind === "map") {
      const v = q.answer.view;
      return {
        focus: v,
        highlight: {},
        animate: true,
      };
    }
    return { focus: { kind: "world" }, highlight: {}, animate: true };
  }
  // Landmark cards: the landmark on the map, and the learner's pin with the line to it.
  if (landmark && country) {
    const pinned = view.outcome.pinned;
    return {
      focus: { kind: "countries", ids: [id] },
      highlight: {
        target: id,
        points: [
          {
            at: [landmark.lon, landmark.lat] as [number, number],
            kind: "target" as const,
            label: landmark.names[locale],
          },
          ...(pinned ? [{ at: pinned, kind: "pin" as const }] : []),
        ],
      },
      animate: true,
      padding: 0.3,
    };
  }
  // City cards: the city on the map; a pin answer adds the pin and the line between them. A
  // not-the-capital card shows the capital and the city it is mistaken for.
  if (city && country) {
    const capital = country.capitals.find((c) => c.roles.includes("primary"));
    const pinned = view.outcome.pinned;
    const points =
      q0.type === "contrast"
        ? [
            ...(capital
              ? [
                  {
                    at: [capital.lon, capital.lat] as [number, number],
                    kind: "target" as const,
                    label: capital.names[locale],
                  },
                ]
              : []),
            {
              at: [city.lon, city.lat] as [number, number],
              kind: "pin" as const,
              label: city.names[locale],
            },
          ]
        : [
            {
              at: [city.lon, city.lat] as [number, number],
              kind: "target" as const,
              label: city.names[locale],
            },
            ...(pinned ? [{ at: pinned, kind: "pin" as const }] : []),
          ];
    return {
      focus: { kind: "countries", ids: [id] },
      highlight: { points },
      animate: true,
      padding: 0.3,
    };
  }
  const chosen =
    !view.outcome.correct && view.outcome.chosenId && learner.world.byId.has(view.outcome.chosenId)
      ? view.outcome.chosenId
      : null;
  return {
    focus: { kind: "countries", ids: [id, ...(chosen ? [chosen] : [])] },
    highlight: { target: id, chosen, labels: [id, ...neighbors] },
    animate: true,
    padding: chosen ? 0.12 : 0.32,
  };
}

/** Group cards: the members on the map, the learner's taps, and wrong picks dashed. */
function groupMapState(
  view: Exclude<SessionView, { kind: "done" }>,
  learner: Learner,
  ctx: StudyContext | null,
  picked: ReadonlySet<string>,
): { focus: MapFocus; highlight: MapHighlight; animate: boolean; padding?: number } {
  const q = view.question;
  const toFocus = (v: MapView): MapFocus => v;
  if (view.kind !== "feedback") {
    if (q.prompt.kind === "groupMap")
      return {
        focus: toFocus(q.prompt.view),
        highlight: { selected: q.prompt.ids },
        animate: true,
      };
    if (q.answer.kind === "taps")
      return { focus: toFocus(q.answer.view), highlight: { selected: [...picked] }, animate: true };
    return { focus: { kind: "world" }, highlight: {}, animate: true };
  }
  const { members, sometimes } = groupMembers(q, ctx);
  const o = view.outcome;
  const chosenGroup = o.chosenId ? learner.world.groupById.get(o.chosenId) : undefined;
  const wrong = o.correct
    ? (o.taps?.wrong ?? [])
    : (o.taps?.wrong ??
      (chosenGroup
        ? chosenGroup.members.filter((id) => !members.includes(id) && learner.world.byId.has(id))
        : o.chosenId && learner.world.byId.has(o.chosenId)
          ? [o.chosenId]
          : []));
  return {
    focus: { kind: "countries", ids: [...members, ...wrong] },
    highlight: {
      target: members,
      chosen: wrong,
      tinted: new Set(sometimes),
      labels: members.length <= 8 ? members : [],
    },
    animate: true,
    padding: 0.12,
  };
}

/**
 * History outlines to draw: the one asked about while it is the prompt, and at feedback the
 * answer plus the learner's wrong pick, with the empires that held the same lands drawn faintly
 * behind an empire for comparison. Never on a prompt where it would give the answer away.
 */
function historyOutlines(
  view: Exclude<SessionView, { kind: "done" }>,
  learner: Learner,
): HistoricalEntity[] | undefined {
  const q = view.question;
  const entity = q.historyId ? learner.world.historyById.get(q.historyId) : undefined;
  if (!entity || entity.kind === "former_name") return undefined;
  if (view.kind !== "feedback") return q.prompt.kind === "historyMap" ? [entity] : undefined;
  const o = view.outcome;
  const wrong =
    !o.correct && o.chosenId && q.answerKind === "history"
      ? learner.world.historyById.get(o.chosenId)
      : undefined;
  const shown = wrong && wrong.kind !== "former_name" ? [entity, wrong] : [entity];
  // Drawn after the answer, as lines only, so their borders show across its fill.
  return [...shown, ...empireContext(entity, learner, shown)];
}

/** At an empire's answer: the other empires that held the same lands, oldest first. */
function empireContext(
  entity: HistoricalEntity,
  learner: Learner,
  exclude: readonly HistoricalEntity[],
): HistoricalEntity[] {
  if (entity.kind !== "empire") return [];
  const empires = learner.world.history.flatMap((e) => (e.kind === "empire" ? [e] : []));
  const skip = new Set([entity.id, ...exclude.map((e) => e.id)]);
  return relatedEmpires(entity, empires).filter((e) => !skip.has(e.id));
}

/** History cards: the outline asked about, then the answer: the outline or today's country. */
function historyMapState(
  view: Exclude<SessionView, { kind: "done" }>,
  learner: Learner,
): { focus: MapFocus; highlight: MapHighlight; animate: boolean; padding?: number } {
  const q = view.question;
  const entity = q.historyId ? learner.world.historyById.get(q.historyId) : undefined;
  if (!entity) return { focus: { kind: "world" }, highlight: {}, animate: true };
  if (view.kind !== "feedback") {
    if (q.prompt.kind === "historyMap")
      return { focus: q.prompt.view, highlight: { selected: entity.id }, animate: true };
    return { focus: { kind: "world" }, highlight: {}, animate: true };
  }
  const o = view.outcome;
  const wrongCountry =
    !o.correct && o.chosenId && learner.world.byId.has(o.chosenId) ? o.chosenId : null;
  if (entity.kind === "former_name") {
    const id = entity.currentCountry;
    const near = learner.world.byId.get(id)?.neighbors.slice(0, 6) ?? [];
    return {
      focus: { kind: "countries", ids: [id, ...near, ...(wrongCountry ? [wrongCountry] : [])] },
      highlight: { target: id, chosen: wrongCountry, labels: [id, ...near] },
      animate: true,
    };
  }
  const wrongOutline = !o.correct && o.chosenId && q.answerKind === "history" ? o.chosenId : null;
  const context = empireContext(entity, learner, []).flatMap((e) =>
    e.id === wrongOutline ? [] : [e.id],
  );
  return {
    focus: outlineView(entity),
    highlight: {
      target: entity.id,
      chosen: wrongOutline ?? wrongCountry,
      context,
      // The timeline beside the map names them; labels here would pile up on one another.
      labels: [entity.id, ...(wrongOutline ? [wrongOutline] : [])],
    },
    animate: true,
    padding: 0.12,
  };
}

/** Physical cards: the feature highlighted or tappable, then the answer with the wrong pick. */
function featureMapState(
  view: Exclude<SessionView, { kind: "done" }>,
  learner: Learner,
  ctx: StudyContext | null,
): { focus: MapFocus; highlight: MapHighlight; animate: boolean; padding?: number } {
  const q = view.question;
  const id = q.featureId ?? "";
  const toFocus = (v: MapView): MapFocus => v;
  if (view.kind !== "feedback") {
    if (q.prompt.kind === "featureMap")
      return { focus: toFocus(q.prompt.view), highlight: { selected: id }, animate: true };
    if (q.answer.kind === "feature")
      return { focus: toFocus(q.answer.view), highlight: {}, animate: true };
    return { focus: { kind: "world" }, highlight: {}, animate: true };
  }
  const o = view.outcome;
  const wrong =
    !o.correct && o.chosenId && learner.world.physicalById.has(o.chosenId) ? o.chosenId : null;
  const focus = ctx ? toFocus(featureView(ctx, id, "new")) : ({ kind: "world" } as MapFocus);
  return {
    focus,
    highlight: { target: id, chosen: wrong, labels: [id, ...(wrong ? [wrong] : [])] },
    animate: true,
    padding: 0.12,
  };
}

/** "Starts with R, 2 words: 5 and 6 letters" for a hint, or one word's letter count. */
export function hintFor(target: string, locale: string, t: TFunction): string {
  const words = target.split(/[\s-]+/).filter(Boolean);
  const letter = target.charAt(0).toUpperCase();
  if (words.length < 2) {
    return t("answer.hintStarts", { letter, count: target.replace(/\s/g, "").length });
  }
  const lengths = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    words.map((w) => String(w.length)),
  );
  return t("answer.hintWords", { letter, count: words.length, lengths });
}
