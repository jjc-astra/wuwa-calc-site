import React from 'react';
import { MAX_NEWS, NEWS } from '../../data/news';
import type { NewsItem } from '../../data/news';
import { viewPath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import { useRankingsStore } from '../../store/useRankingsStore';
import { RouteLink } from '../common/RouteLink';

const formatDate = (date: string): string => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const openNews = ({ view, rankingTab }: NewsItem) => {
  if (!view) return;
  if (rankingTab) {
    const { setActiveTab, setPage } = useRankingsStore.getState();
    setActiveTab(rankingTab);
    setPage(1);
  }
  goTo(viewPath(view));
};

/** Recent site and data updates, most opening the page they're about. */
export const WhatsNew: React.FC = () => (
  <div className="landing-news">
    {NEWS.slice(0, MAX_NEWS).map(item => {
      const { date, kind, title, text, view } = item;
      const content = (
        <>
          <time className="landing-news-date" dateTime={date}>{formatDate(date)}</time>
          <div>
            <h3>{title} <span className={`caps-tag pill-badge outline-badge landing-news-${kind}`}>{kind}</span></h3>
            <p>{text}</p>
          </div>
        </>
      );
      return view
        ? <RouteLink key={title} className="landing-news-item" href={viewPath(view)} onNavigate={() => openNews(item)}>{content}</RouteLink>
        : <div key={title} className="landing-news-item">{content}</div>;
    })}
  </div>
);
