import type { ComponentType } from 'react';
import type { IconProps } from '../components/common/icons';
import { CalculatorIcon, BuilderIcon, RankingsIcon, GuideIcon } from '../components/common/icons';
import type { ViewId } from './routes';

export type { ViewId };

export interface NavItem {
  id: ViewId;
  label: string;
  // What it's for, on the home page.
  goal: string;
  description: string;
  icon: ComponentType<IconProps>;
}

// Main pages, in nav order.
export const NAV_ITEMS: NavItem[] = [
  {
    id: 'guide',
    label: 'Character Guide',
    goal: 'Look up a character',
    description: 'Their best teams, weapons, echoes and sequences.',
    icon: GuideIcon
  },
  {
    id: 'rankings',
    label: 'Rotation Rankings',
    goal: 'Compare teams',
    description: 'Every ranked rotation by DPS or difficulty, with its timeline.',
    icon: RankingsIcon
  },
  {
    id: 'calculator',
    label: 'Rotation Calculator',
    goal: 'Test your own rotation',
    description: 'Build a team, lay out its moves and see the damage.',
    icon: CalculatorIcon
  },
  {
    id: 'builder',
    label: 'Mechanics Builder',
    goal: 'See how it’s calculated',
    description: 'View or edit every character’s moves, buffs and multipliers.',
    icon: BuilderIcon
  }
];
