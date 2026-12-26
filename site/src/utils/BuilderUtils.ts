import type { MechanicNode } from '../types';
import { CommonUtils } from './Common';
import { DataLoader } from './DataLoader';
import { MECHANICS_NOTATION } from '../data/db';
import { getStanceChanges } from './Stance';

export const BuilderUtils = {
  /** Node as saved JSON: defaults dropped, numeric strings as numbers. */
  cleanMechanicNode: (node: MechanicNode, activeChar: string | null): Record<string, any> => {
    const clean: Record<string, any> = { name: node.name };
    if (node.category) clean.category = node.category;
    if (node.provider && node.provider !== activeChar) clean.provider = node.provider;
    if (node.isPassive) clean.isPassive = true;
    if (node.isSwapInDefault) clean.isSwapInDefault = true;
    if (node.modeScope && node.modeScope !== 'both') clean.modeScope = node.modeScope;
    if (node.triggerRule) clean.triggerRule = node.triggerRule;
    if (node.castTypes && node.castTypes.length > 0) clean.castTypes = node.castTypes;
    if (node.dmgTypes && node.dmgTypes.length > 0) clean.dmgTypes = node.dmgTypes;

    if (node.castResources && Object.keys(node.castResources).length > 0) clean.castResources = node.castResources;
    if (node.hitResources && Object.keys(node.hitResources).length > 0) clean.hitResources = node.hitResources;
    if (node.cancelTimings && node.cancelTimings.length > 0) clean.cancelTimings = node.cancelTimings;
    if (node.priorityTimeline && node.priorityTimeline.length > 0) clean.priorityTimeline = node.priorityTimeline;
    if (node.effects && node.effects.length > 0) clean.effects = node.effects;
    if (node.hitMults && node.hitMults.length > 0) clean.hitMults = node.hitMults;
    if (node.hitCondition?.trim()) clean.hitCondition = node.hitCondition;
    if (node.actsForUnit) clean.actsForUnit = true;
    if (node.simultaneous) clean.simultaneous = true;
    if (node.allowSimultaneous) clean.allowSimultaneous = true;
    if (node.variantOf?.trim()) clean.variantOf = node.variantOf.trim();
    if (node.scalar) clean.scalar = node.scalar;

    if (!node.isPassive) {
      if (node.input) clean.input = node.input;
      if (node.inputType) clean.inputType = node.inputType;
      if (node.altInputs?.length) clean.altInputs = node.altInputs.filter(b => b?.input);
      if (node.stanceReq && node.stanceReq !== 'Any') clean.stanceReq = node.stanceReq;
      const stanceChanges = getStanceChanges(node);
      if (stanceChanges.length > 0) {
        clean.stanceChanges = stanceChanges.map(c => ({
          stance: c.stance,
          time: CommonUtils.parseMixed(c.time) ?? 0,
          ...(c.triggerRule?.trim() && { triggerRule: c.triggerRule.trim() })
        }));
      }

      if (node.inputType === 'Release') {
        const cfg = node.holdConfig || {};
        const holdCfg: Record<string, any> = {};
        const d = MECHANICS_NOTATION.HOLD_DEFAULTS;
        const mode = cfg.cursorMode || d.CURSOR_MODE;
        if (cfg.cursorMode && cfg.cursorMode !== d.CURSOR_MODE) holdCfg.cursorMode = cfg.cursorMode;
        if (cfg.cursorSpeed !== undefined && cfg.cursorSpeed !== d.CURSOR_SPEED) holdCfg.cursorSpeed = cfg.cursorSpeed;
        if (cfg.forteSlot && cfg.forteSlot !== d.FORTE_SLOT) holdCfg.forteSlot = cfg.forteSlot;
        if (cfg.retainCursor) holdCfg.retainCursor = true;
        // Clamp has no window.
        if (mode !== 'clamp') {
          const wCenter = cfg.windowCenter !== undefined ? String(cfg.windowCenter).trim() : '';
          if (wCenter && wCenter !== d.WINDOW_CENTER) holdCfg.windowCenter = wCenter;
          const wSize = cfg.windowSize !== undefined ? String(cfg.windowSize).trim() : '';
          if (wSize && wSize !== d.WINDOW_SIZE) holdCfg.windowSize = wSize;
        }
        if (Object.keys(holdCfg).length > 0) clean.holdConfig = holdCfg;
      }

      const priority = CommonUtils.parseMixed(node.priority);
      if (priority !== undefined) clean.priority = priority;
      const comboOrder = Number(node.comboOrder);
      if (comboOrder) clean.comboOrder = comboOrder;
      const comboWindow = CommonUtils.parseMixed(node.comboWindow);
      if (comboWindow !== undefined) clean.comboWindow = comboWindow;
      const actionDuration = CommonUtils.parseMixed(node.actionDuration);
      if (actionDuration !== undefined) clean.actionDuration = actionDuration;
      const cooldown = CommonUtils.parseMixed(node.cooldown);
      if (cooldown !== undefined) clean.cooldown = cooldown;
      const maxCharges = CommonUtils.parseMixed(node.maxCharges);
      if (maxCharges !== undefined && Number(maxCharges) > 1) clean.maxCharges = maxCharges;
      if (node.shareCooldownWith) clean.shareCooldownWith = node.shareCooldownWith;
      const swapTiming = CommonUtils.parseMixed(node.swapTiming);
      if (swapTiming !== undefined) clean.swapTiming = swapTiming;
      const outroBuffStart = CommonUtils.parseMixed(node.outroBuffStart);
      if (outroBuffStart !== undefined && Number(outroBuffStart) !== 0) clean.outroBuffStart = outroBuffStart;
      const freezeTime = CommonUtils.parseMixed(node.freezeTime);
      if (freezeTime !== undefined) clean.freezeTime = freezeTime;
      const freezeStart = CommonUtils.parseMixed(node.freezeStart);
      if (freezeStart !== undefined && Number(freezeStart) !== 0) clean.freezeStart = freezeStart;
      const motionStop = CommonUtils.parseMixed(node.motionStop);
      if (motionStop !== undefined) clean.motionStop = motionStop;
      const motionStopStart = CommonUtils.parseMixed(node.motionStopStart);
      if (motionStopStart !== undefined && Number(motionStopStart) !== 0) clean.motionStopStart = motionStopStart;
    }

    // Also read by procs; must survive cleaning.
    const dmgStart = CommonUtils.parseMixed(node.damageTimeframe?.start);
    const dmgEnd = CommonUtils.parseMixed(node.damageTimeframe?.end);
    if (dmgStart !== undefined || dmgEnd !== undefined) {
      clean.damageTimeframe = {};
      if (dmgStart !== undefined) clean.damageTimeframe.start = dmgStart;
      if (dmgEnd !== undefined) clean.damageTimeframe.end = dmgEnd;
    }
    // Blanks become null; trailing blanks dropped.
    if (Array.isArray(node.hitFrames)) {
      const hitFrames = node.hitFrames.map(v => CommonUtils.parseMixed(v) ?? null);
      while (hitFrames.length > 0 && hitFrames[hitFrames.length - 1] === null) hitFrames.pop();
      if (hitFrames.some(v => v !== null)) clean.hitFrames = hitFrames;
    }

    return clean;
  },

  guessCategory: (mechData: MechanicNode): string => {
    const casts = mechData.castTypes || [];
    if (casts.includes('Basic') || casts.includes('Heavy') || casts.includes('Dodge')) return 'Basic Attack';
    if (casts.includes('Skill')) return 'Resonance Skill';
    if (casts.includes('Liberation')) return 'Resonance Liberation';
    if (casts.includes('Intro')) return 'Intro';
    if (casts.includes('Outro')) return 'Outro';
    if (casts.includes('TuneBreak')) return 'Tune Break';
    return 'Inherent Skill';
  },

  /** Highlighted HTML, one `.code-line` per line. */
  syntaxHighlight: (str: string): string => {
    const escaped = str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const highlighted = escaped.replace(
      /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\/\/.*|\b[a-zA-Z_][a-zA-Z0-9_]*\s*:)/g,
      (match) => {
        let cls = 'syntax-number';
        if (/^"/.test(match)) cls = /:$/.test(match) ? 'syntax-key' : 'syntax-string';
        else if (/true|false/.test(match)) cls = 'syntax-boolean';
        else if (/^\/\//.test(match)) cls = 'syntax-comment';
        else if (/:$/.test(match)) cls = 'syntax-key';
        return `<span class="${cls}">${match}</span>`;
      }
    );

    return highlighted
      .split('\n')
      .map(line => {
        const indentCount = (line.match(/^\s*/) || [''])[0].length;
        return `<div class="code-line" style="--indent: ${indentCount}ch">${line || ' '}</div>`;
      })
      .join('');
  },

  /** Output pane text, raw and highlighted. */
  formatJSONOutput: (
    activeChar: string | null,
    baseStats: Record<string, any>,
    mechanicsObj: Record<string, any>,
    isWeapon = false,
    mechFolder = 'characters'
  ) => {
    if (!activeChar) return { charJsonString: '', mechJsonString: '', highlightedHTML: '' };
    let charStr = '';
    let mechStr = '';
    let visualOutput = '';

    const hasBaseStats = Object.keys(baseStats).length > 0;
    const hasMechanics = Object.keys(mechanicsObj).length > 0;

    if (hasBaseStats) {
      const singleLineJson = JSON.stringify(baseStats)
        .replace(/,"/g, ', "')
        .replace(/":/g, '": ');
      charStr = `"${activeChar}": ${singleLineJson},`;
      const folder = isWeapon ? 'weapons' : 'characters';
      visualOutput += `// Update this object in data/db_${folder}.json\n${charStr}\n\n`;
    }

    if (hasMechanics) {
      const cleanedMechanics: Record<string, any> = {};
      Object.entries(mechanicsObj).forEach(([id, node]) => {
        cleanedMechanics[id] = BuilderUtils.cleanMechanicNode(node as MechanicNode, activeChar);
      });
      mechStr = JSON.stringify(cleanedMechanics, null, 2);
      mechStr = mechStr.replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner) => {
        return '[' + inner.replace(/\s*\n\s*/g, ' ').trim() + ']';
      });

      visualOutput += `// Save this exact JSON to: data/${DataLoader.mechanicPath(mechFolder, activeChar)}\n${mechStr}`;
    } else if (!hasBaseStats) {
      visualOutput += `// Add mechanic nodes to generate output!`;
    }

    return {
      charJsonString: charStr,
      mechJsonString: mechStr,
      highlightedHTML: BuilderUtils.syntaxHighlight(visualOutput)
    };
  }
};