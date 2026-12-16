import React from 'react';
import { NAV_ITEMS } from '../config/nav';
import type { ViewId } from '../config/nav';
import { viewPath } from '../config/routes';
import { goTo } from '../hooks/useRoute';
import { SITE_LINKS } from '../data/db';
import { RouteLink } from './common/RouteLink';
import { useRankedCharacters } from './guide/useRankedCharacters';
import { NewCharacters } from './landing/NewCharacters';
import { TopTeams } from './landing/TopTeams';
import { WhatsNew } from './landing/WhatsNew';

interface LandingPageProps {
  onNavigate: (view: ViewId) => void;
  dataReady: boolean;
}

const PageLink: React.FC<{ view: ViewId; children: React.ReactNode }> = ({ view, children }) => (
  <RouteLink href={viewPath(view)} onNavigate={() => goTo(viewPath(view))}>{children}</RouteLink>
);

const DataRepoLink: React.FC = () => (
  <a href={SITE_LINKS.DATA_REPO_URL} target="_blank" rel="noopener noreferrer">wuwa-calc-data</a>
);

// Also serves as crawlable site description.
const FAQ: { question: string; answer: React.ReactNode }[] = [
  {
    question: 'What is WuWa Calculator?',
    answer: 'A free Wuthering Waves rotation simulator. It plays a team’s rotation hit by hit and reports total damage, DPS, damage over time, per-character and per-skill contribution, substat worth, and a timeline of the whole fight. The questions below cover where to start, depending on what you’re after.'
  },
  {
    question: 'I just want to see results. Where do I look?',
    answer: <>
      The <PageLink view="guide">Character Guide</PageLink> turns ranked rotations into per-character builds and team
      comparisons, including sequence, weapon and echo comparisons. <PageLink view="rankings">Rotation Rankings</PageLink> are
      the leaderboards behind it, comparing optimized rotations and DPS across teams and characters.
    </>
  },
  {
    question: 'How do I design a rotation for a character?',
    answer: <>
      Open the <PageLink view="calculator">Rotation Calculator</PageLink>. In Build Team, pick up to three characters and set
      each one’s weapon, sequence, echo layout, main echo and sonata sets, or load a recommended build. In Build Rotation,
      add each move (basic and heavy attacks, skills, liberations, intros, outros, echo skills) in the order you play them.
      Results update as you edit, and you can pin a rotation to compare it against another. Rotations that are legal in game
      can be submitted to the rankings as a pull request on <DataRepoLink />.
    </>
  },
  {
    question: 'How do I add or edit a character’s mechanics?',
    answer: <>
      Use the <PageLink view="builder">Mechanics Builder</PageLink>: every character, weapon, echo and sonata set the
      calculator runs on is authored there, and you can inspect or edit any of them. Edits apply to your own calculator
      straight away. Finished implementations can be contributed as a pull request on <DataRepoLink />.
    </>
  },
  {
    question: 'How is Wuthering Waves damage calculated?',
    answer: 'Each character, weapon, echo and sonata set is described as mechanics data: its skill multipliers, buffs, resources and conditions. The calculator plays the rotation through those mechanics in order, tracking which buffs are active at each hit, then applies the damage formula: the scaling stat (ATK, HP or DEF) times the skill multiplier, damage bonus, amplification, crit, and the enemy DEF and RES multipliers.'
  },
  {
    question: 'Is it free? Do I need an account?',
    answer: 'It is free, with no account or sign-in. Your teams, rotations and settings are saved in your browser.'
  }
];

const RankedSections: React.FC = () => {
  const { entries, rankedCharacters, status } = useRankedCharacters();
  return (
    <>
      <section className="landing-section landing-new">
        <h2 className="panel-header-main">New characters</h2>
        <NewCharacters entries={entries} />
      </section>
      {status !== 'error' && (
        <section className="landing-section">
          <h2 className="panel-header-main">Top teams</h2>
          <TopTeams entries={entries} />
          <p className="landing-note">
            {entries.length > 0 && <>Each Main DPS’s best team at S0, by 2-minute DPS. </>}
            <PageLink view="rankings">{entries.length > 0 ? `See all ${entries.length} rotations for ${rankedCharacters.size} characters` : 'See the rankings'}</PageLink>
          </p>
        </section>
      )}
    </>
  );
};

/** Home page. */
export const LandingPage: React.FC<LandingPageProps> = ({ onNavigate, dataReady }) => (
  <div className="landing-page">
    <div className="landing-hero">
      <h1>
        <span className="accent">WuWa</span> Calculator
      </h1>
      <p>A Wuthering Waves damage calculator and team rotation simulator. Compare teams, characters and investment levels, or build and optimize your own rotations.</p>
    </div>

    <div className="landing-start">
      {NAV_ITEMS.map(item => (
        <RouteLink key={item.id} className="landing-start-item" href={viewPath(item.id)} onNavigate={() => onNavigate(item.id)}>
          <item.icon size={20} />
          <div>
            <h3>{item.goal} <span className="landing-start-page">{item.label}</span></h3>
            <p>{item.description}</p>
          </div>
        </RouteLink>
      ))}
    </div>

    <div className="landing-main">{dataReady && <RankedSections />}</div>

    <section className="landing-section landing-whats-new">
      <h2 className="panel-header-main">What’s new</h2>
      <WhatsNew />
    </section>

    <section className="landing-section landing-faq">
      <h2 className="panel-header-main">FAQ</h2>
      {FAQ.map(({ question, answer }) => (
        // Shared name: one answer open at a time.
        <details key={question} name="landing-faq">
          <summary>{question}</summary>
          <p>{answer}</p>
        </details>
      ))}
    </section>
  </div>
);
