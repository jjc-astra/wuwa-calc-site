// Dual-handle range slider: two overlapping range inputs over a fill div.
import React from 'react';
import { CommonUtils } from '../../utils/Common';

export interface RangeValue {
  min: number;
  max: number;
}

interface RangeSliderProps {
  min: number;
  max: number;
  value: RangeValue;
  onChange: (next: RangeValue) => void;
  step?: number;
  // Labeled marks; each step by default.
  tickStep?: number;
}

export const RangeSlider: React.FC<RangeSliderProps> = ({ min, max, value, onChange, step = 1, tickStep = step }) => {
  const span = max - min || 1;
  const fillLeft = ((value.min - min) / span) * 100;
  const fillRight = ((max - value.max) / span) * 100;
  const ticks = Array.from({ length: Math.floor((max - min) / tickStep) + 1 }, (_, i) => min + i * tickStep);

  const handleMinChange = (raw: number) => {
    const next = CommonUtils.clampToRange(raw, min, value.max);
    onChange({ ...value, min: next });
  };
  const handleMaxChange = (raw: number) => {
    const next = CommonUtils.clampToRange(raw, value.min, max);
    onChange({ ...value, max: next });
  };

  return (
    <div className="range-slider">
      <div className="range-slider-track-wrap">
        <div className="range-slider-track" />
        <div className="range-slider-range" style={{ left: `${fillLeft}%`, right: `${fillRight}%` }} />
        <input
          type="range"
          className="range-slider-input"
          min={min}
          max={max}
          step={step}
          value={value.min}
          onChange={e => handleMinChange(Number(e.target.value))}
        />
        <input
          type="range"
          className="range-slider-input"
          min={min}
          max={max}
          step={step}
          value={value.max}
          onChange={e => handleMaxChange(Number(e.target.value))}
        />
      </div>
      <div className="range-slider-ticks">
        {ticks.map(t => {
          const pos = ((t - min) / span) * 100;
          const inRange = t >= value.min && t <= value.max;
          return (
            <div key={t} className="range-slider-tick" style={{ left: `${pos}%` }}>
              <span className="range-slider-tick-mark" />
              <span className={`range-slider-tick-label ${inRange ? 'is-active' : ''}`}>{t}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
