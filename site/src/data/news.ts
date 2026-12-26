// The home page's "What's new" feed, newest first. The oldest drop off past MAX_NEWS.
import type { ViewId } from '../config/routes';
import { DIFFICULTY_TAB } from './rankingTabs';
import type { RankingTab } from './rankingTabs';

export interface NewsItem {
  // YYYY-MM-DD
  date: string;
  kind: 'new' | 'improved';
  title: string;
  text: string;
  // The page it opens; none: plain text.
  view?: ViewId;
  // For 'rankings': the tab it opens on.
  rankingTab?: RankingTab;
}

export const MAX_NEWS = 8;

export const NEWS: NewsItem[] = [
  {
    date: '2026-12-26', kind: 'improved', title: 'More accurate mid-air timing', view: 'builder',
    text: 'Every character now leaves and returns to the ground at the right moment in each move, and a Tune Break brings them back down, so warnings and rankings are more accurate.'
  },
  {
    date: '2026-12-25', kind: 'new', title: 'Difficulty and wait time in results', view: 'calculator',
    text: "The calculator's results now rate how hard your rotation is to play, and Rotation Time shows waiting on its own instead of counting it for a character."
  },
  {
    date: '2026-12-25', kind: 'new', title: 'New Denia rotations', view: 'rankings',
    text: 'Optimized rotations for Denia, Lynae and Mornye, at S0 and at S6 Denia.'
  },
  {
    date: '2026-12-24', kind: 'improved', title: 'Lynae and Denia accuracy', view: 'builder',
    text: "Lynae's leaps and mid-air heavy and Denia's Erosion Field now follow their kits. The Mechanics Builder also gains conditions for being in mid-air and for a move's latest cast."
  },
  {
    date: '2026-12-24', kind: 'improved', title: 'Smoother repeat blocks', view: 'calculator',
    text: 'Moving, pasting or adding rows now keeps repeat blocks intact, and rows can be dropped straight into the start or end of one.'
  },
  {
    date: '2026-12-23', kind: 'improved', title: 'Redesigned character guides', view: 'guide',
    text: 'Guides now go step by step: pick a team, see what to invest in, then follow the new move list for the opener and loop.'
  },
  {
    date: '2026-12-21', kind: 'new', title: 'Move variants and hit conditions', view: 'builder',
    text: 'In the Mechanics Builder, a move can be marked as a variant of another, so rules for one cover both, and each hit can have its own condition, like only landing while on field.'
  },
  {
    date: '2026-12-20', kind: 'new', title: 'Outro at Last Hit', view: 'calculator',
    text: 'A move before an Outro can now be set to swap on its last hit, so its full damage lands before the next character comes in.'
  },
  {
    date: '2026-12-20', kind: 'new', title: 'More Hiyuki teams', view: 'rankings',
    text: '11 new Optimized rotations for Hiyuki, with Lucilla, Lynae, Chisa, Suisui and more.'
  },
  {
    date: '2026-12-19', kind: 'improved', title: 'More accurate timelines', view: 'rankings',
    text: "Rotations can start on any character, echoes fire with the move they're cast alongside, and JCCs are supported."
  },
  {
    date: '2026-12-18', kind: 'improved', title: 'Clearer combo warnings', view: 'calculator',
    text: "When a move can't combo, its warning now says what's missing, like the move it needs first or a buff it needs."
  },
  {
    date: '2026-12-16', kind: 'improved', title: 'New card look', view: 'guide',
    text: 'Characters, weapons and echoes have new cards, with each character in their own colors.'
  },
  {
    date: '2026-12-16', kind: 'new', title: 'New home page',
    text: 'See the newest characters, the top teams and recent updates at a glance.'
  },
  {
    date: '2026-12-16', kind: 'new', title: 'Difficulty ratings', view: 'rankings', rankingTab: DIFFICULTY_TAB,
    text: 'Ranked rotations now have a star rating for how hard they are to play. Filter or sort by it, or see it over time in a guide.'
  },
  {
    date: '2026-12-16', kind: 'new', title: 'Over 100 new rotations', view: 'rankings',
    text: 'Many more teams to compare, with Default and Optimized rotations.'
  },
  {
    date: '2026-12-16', kind: 'new', title: 'Search by role', view: 'rankings',
    text: 'Search a character, then pick Main DPS, Sub DPS or Support to see only those teams.'
  },
  {
    date: '2026-12-16', kind: 'improved', title: 'Faster character guides', view: 'guide',
    text: 'DPS and team comparisons show right away while the rest fills in.'
  },
  {
    date: '2026-12-15', kind: 'new', title: '39 more characters', view: 'guide',
    text: 'Almost all of them have ranked teams and a guide of their own.'
  },
  {
    date: '2026-11-01', kind: 'new', title: 'Damage over time chart', view: 'calculator',
    text: 'Follow a rotation’s damage against the boss’s HP, with a view for the ending rotation.'
  }
];
