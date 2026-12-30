// The scheduler: ts-fsrs for cards, and the reading and writing loops. Pure
// functions over the format's schedule types plus a queue query over a vault.

export { dayOf, dayStart, addDays, isDay, whenToDate, instantOf, daysBetween } from './dates.js';
export { grade, preview, toFsrs, fromFsrs, GRADES, type Grade } from './card.js';
export * as reading from './read.js';
export * as writing from './write.js';
export { advanceRead, pointOn, heldOver, readPri, extentOf, readingLeft, finishes, finishOf, leftToFinish, type ReadAction, type Pace } from './read.js';
export { advanceWrite, type WriteAction } from './write.js';
export {
  firstGap, sectionSpan, sectionState, headingAt, sectionInQueue, enrolSection, dismissed, broughtBack, advanceSchedule, nextGap, findHeading, advanceSection,
  passagesOf, newPassage, type Passage,
} from './section.js';
export { grow, grownAt, elapsedBase, nextIntervals, postponed, POSTPONE_FACTOR, cadence, cadenceWords, KAPPA, hashSeed, mulberry32, gammaSample, betaSample, sampleKey } from './growth.js';
export {
  queue, queueItems, sortQueue, stepsAhead, sameItem, docItems, passageItem, counts, inScope, isDue, cardGroups, isSuspended, scheduleOf, cardDirs, dirPri, burySiblings, gradeItem, learnItem, neverTested, owesLearning, metElsewhere, itemOwesLearning, regradeFrom, wasLeeched, numberBlank, newId, cardId,
  fold, overflow, postponeOverflow, isBacklog, itemSeed, itemKey,
  type QueueItem, type Fold, type CardItem, type ReadItem, type WriteItem, type SectionItem, type GroupKey, type Dir, type Scope, type Counts, type GradeOptions,
} from './queue.js';
export {
  CURVE_GRID, applyScores, canonicalLog, crossing, dueOf, indexLog, logKeyOf, recallOf, schedCardOf, scoreKey, slotKeys, slotted,
  type Outcome, type SchedCard, type SchedContext, type Scheduler, type Score,
} from './slot.js';
export {
  FSRS7_ID, FSRS7_MIN_ITEMS, fitCards, fitItems, fitReviews, fsrs7FitIn, fsrs7Scheduler, fsrs7State, fsrs7Weights, wholeFor, wholeHistory,
  type FitReview, type Fsrs7Fit, type Fsrs7State,
} from './fsrs7.js';
export { bareLined, withState, stronger, cardsById, partnerOf, linkedWith, buryLinked, copyToPartner, type LinkedCard } from './links.js';
export {
  OPTION_DEFAULTS, OPTION_KEYS, ownersOf, resolveOptions, allowanceOf, meterQueue, spentToday, becomesLeech, isNewItem,
  examNewQuota,
  type DeckOptions, type OptionKey, type Resolved, type Spent, type MeterContext, type SpentReview,
} from './options.js';
export {
  EXAM_WINDOW, READ_LEAD, NEW_LEAD, PASS_BLOCKS, examKey, examsAt, activeExam, upcomingExam, daysFrom, examWindow, windowDay, lineKey,
  capForExam, pacedInterval, perPassOf, passesLeft, readTarget, examQueue, recallAt, examLeft,
  type ExamAt, type ExamLeft,
} from './exams.js';
