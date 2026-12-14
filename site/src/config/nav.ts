import type { ComponentType } from 'react';
import type { IconProps } from '../components/common/icons';
import { CalculatorIcon, BuilderIcon, RankingsIcon, GuideIcon } from '../components/common/icons';
import type { ViewId } from './routes';

export type { ViewId };

export interface NavItem {
  id: ViewId;
  label: string;
  description: string;
  icon: ComponentType<IconProps>;
}

// Main pages, in nav order.
export const NAV_ITEMS: NavItem[] = [
  {
    id: 'guide',
    label: 'Character Guide',
    description: 'Compare a character’s teams, sequences, weapons and echoes.',
    icon: GuideIcon
  },
  {
    id: 'rankings',
    label: 'Rotation Rankings',
    description: 'See every team’s DPS side by side, then open any of them in the guide.',
    icon: RankingsIcon
  },
  {
    id: 'calculator',
    label: 'Rotation Calculator',
    description: 'Build a team rotation and calculate its total damage output.',
    icon: CalculatorIcon
  },
  {
    id: 'builder',
    label: 'Mechanics Builder',
    description: 'Author and edit the DSL-driven character mechanics used by the calculator.',
    icon: BuilderIcon
  }
];
