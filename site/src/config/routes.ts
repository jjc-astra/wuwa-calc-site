// No imports: vite.config.ts uses this too.

export type ViewId = 'landing' | 'calculator' | 'builder' | 'rankings' | 'guide' | 'about';

export const VIEW_IDS: ViewId[] = ['landing', 'calculator', 'builder', 'rankings', 'guide', 'about'];

export const SITE_URL = 'https://wuwacalc.com';
export const SITE_NAME = 'WuWa Calculator';

export interface PageMeta {
  title: string;
  description: string;
}

/** <title> and meta description per view. */
export const PAGE_META: Record<ViewId, PageMeta> = {
  landing: {
    title: 'WuWa Calculator | Wuthering Waves Damage & Rotation Calculator',
    description: 'Free Wuthering Waves calculator and rotation simulator. Calculate character damage, team DPS, weapon and echo set value, and substat worth across full combat rotations.'
  },
  calculator: {
    title: 'Rotation Calculator | WuWa Calculator',
    description: 'Build a Wuthering Waves team with weapons, echoes and sonata sets, lay out its rotation, and see total damage, DPS, contribution breakdowns and a hit-by-hit timeline.'
  },
  builder: {
    title: 'Mechanics Builder | WuWa Calculator',
    description: 'Author and edit the character, weapon, echo and sonata set mechanics that the WuWa Calculator\'s Wuthering Waves damage simulation runs on.'
  },
  rankings: {
    title: 'Rotation Rankings | WuWa Calculator',
    description: 'Wuthering Waves rotation leaderboards: compare optimized team rotations and DPS across teams and characters.'
  },
  guide: {
    title: 'Character Guide | WuWa Calculator',
    description: 'Wuthering Waves character builds and team comparisons, calculated from optimized ranked rotations.'
  },
  about: {
    title: 'About | WuWa Calculator',
    description: 'How the WuWa Calculator works: flowcharts of its Wuthering Waves combat simulation, data pipeline and codebase.'
  }
};

export const guideCharacterMeta = (character: string): PageMeta => ({
  title: `${character} Guide | ${SITE_NAME}`,
  description: `${character} builds and teams for Wuthering Waves: weapon, echo and sequence comparisons calculated from optimized ranked rotations.`
});

// Trailing "/" matches GitHub Pages' index.html paths.
export const viewPath = (view: ViewId): string => (view === 'landing' ? '/' : `/${view}/`);

export const calculatorPath = (step: 1 | 2): string => `/calculator/step-${step}/`;

/** rotation: a ranking entry id to open the guide on; r0Slots: team slots on their R0 weapon. */
export const guidePath = (character?: string, rotation?: string, r0Slots: number[] = []): string => {
  const path = character ? `/guide/${encodeURIComponent(character)}/` : '/guide/';
  if (!rotation) return path;
  return `${path}?rotation=${encodeURIComponent(rotation)}${r0Slots.length > 0 ? `&r0=${r0Slots.join('')}` : ''}`;
};

/** The rotation a guidePath link opens on. */
export function linkedRotation(search: string): { id: string | null; r0Slots: number[] } {
  const params = new URLSearchParams(search);
  return { id: params.get('rotation'), r0Slots: [...(params.get('r0') ?? '')].map(Number) };
}
