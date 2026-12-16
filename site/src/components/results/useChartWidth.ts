import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { uiScale } from '../../utils/Common';

/** A chart svg's width in design units. `isShown`: whether the svg is rendered. */
export function useChartWidth(ref: RefObject<SVGSVGElement | null>, initial: number, isShown: boolean): number {
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w / uiScale());
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, isShown]);
  return width;
}
