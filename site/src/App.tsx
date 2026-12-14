import { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { LandingPage } from './components/LandingPage';
import { CharacterGuidePage } from './components/guide/CharacterGuidePage';
import { MechanicsBuilder } from './components/builder/MechanicsBuilder';
import { TeamBuilder } from './components/roster/TeamBuilder';
import { RotationBuilder } from './components/rotation/RotationBuilder';import { ResultsPanel } from './components/results/ResultsPanel';
import { RotationRankingsPage } from './components/rankings/RotationRankingsPage';
import { AboutPage } from './components/about/AboutPage';
import { FreshnessConflictDialog } from './components/common/FreshnessConflictDialog';
import { DataLoader } from './utils/DataLoader';
import { checkTeamFreshness, checkBuilderItemFreshness } from './utils/dataFreshness';
import { useRosterStore } from './store/useRosterStore';
import { useRankingsStore } from './store/useRankingsStore';
import { useBuilderStore, mechFolderFor } from './store/useBuilderStore';
import { useRoute } from './hooks/useRoute';
import type { ViewId } from './config/routes';
import './assets/css/palette.css';
import './assets/css/components.css';
import './assets/css/calculator.css';
import './assets/css/builder.css';
import './assets/css/landing.css';
import './assets/css/results.css';
import './assets/css/rankings.css';
import './assets/css/timeline.css';
import './assets/css/guide.css';
import './assets/css/about.css';

// Shared so StrictMode's double mount doesn't fetch twice.
let startupLoad: Promise<void> | null = null;

// Loads databases, routes pages, and rechecks data on refocus.
export default function App() {
  const [{ view: currentView, step: activeStep, guideCharacter }, navigate] = useRoute();
  const [isLoaded, setIsLoaded] = useState(false);
  // Page key: a nav click starts the page over.
  const [visit, setVisit] = useState(0);

  // Nav bar and home page links open a page's default view.
  const openPage = (view: ViewId) => {
    if (view === 'rankings') useRankingsStore.getState().resetView();
    if (view === 'builder') useBuilderStore.getState().setActiveChar(null);
    setVisit(v => v + 1);
    navigate(view);
  };

  // Reloads the Builder's open entity if it changed. `force`: reload regardless.
  const refreshActiveBuilderItem = async (force = false) => {
    const { activeChar, activeFolder, activeRarity, setActiveChar } = useBuilderStore.getState();
    if (!activeChar) return;
    const evicted = await checkBuilderItemFreshness(mechFolderFor(activeFolder), activeChar);
    if (force || evicted.length > 0) await setActiveChar(activeChar, activeFolder, activeRarity);
  };

  useEffect(() => {
    startupLoad ??= DataLoader.initDatabases();
    startupLoad.then(async () => {
      // Only activeChar is persisted.
      await refreshActiveBuilderItem(true);
      setIsLoaded(true);
    });
  }, []);

  // Freshness check on tab focus.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (currentView === 'calculator') {
        checkTeamFreshness(useRosterStore.getState().team);
      } else if (currentView === 'rankings' || currentView === 'guide') {
        useRankingsStore.getState().load();
      } else if (currentView === 'builder') {
        refreshActiveBuilderItem();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [currentView]);

  // Builder poll: visibilitychange doesn't fire for side-by-side windows.
  useEffect(() => {
    if (currentView !== 'builder') return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refreshActiveBuilderItem();
    }, 3000);
    return () => clearInterval(interval);
  }, [currentView]);

  return (
    <div id="app-layout">
      <Header currentView={currentView} onNavClick={openPage} guideCharacter={guideCharacter} />

      {currentView === 'landing' && <LandingPage onNavigate={openPage} dataReady={isLoaded} />}

      {currentView !== 'landing' && !isLoaded && (
        <div className="flex-center" style={{ flex: 1, color: 'var(--accent)' }}>
          Loading databases...
        </div>
      )}

      {isLoaded && currentView === 'calculator' && (
        <div className="calculator-layout">
          <ResultsPanel collapsed={activeStep === 1} />
          <div className="calculator-steps">
            <TeamBuilder
              isOpen={activeStep === 1}
              onToggle={() => navigate('calculator', activeStep === 1 ? 2 : 1)}
            />
            <RotationBuilder
              isOpen={activeStep === 2}
              onToggle={() => navigate('calculator', activeStep === 2 ? 1 : 2)}
            />
          </div>
        </div>
      )}

      {isLoaded && currentView === 'builder' && <MechanicsBuilder key={visit} />}

      {isLoaded && currentView === 'rankings' && <RotationRankingsPage key={visit} />}

      {isLoaded && currentView === 'guide' && <CharacterGuidePage key={visit} character={guideCharacter} />}

      {isLoaded && currentView === 'about' && <AboutPage />}

      {isLoaded && <FreshnessConflictDialog />}
    </div>
  );
}
