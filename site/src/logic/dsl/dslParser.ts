import { DSL_POINTERS, DSL_PARSER_SCALAR_EXTRAS } from './dslRegistry';
import { getNegativeStatusMult } from '../combat/negativeStatus';

export interface CompiledDSL {
  triggers: Array<{ event: string; modifiers: string[]; args: (string | number)[] }>;
  evaluate: (ctx: unknown, equipper?: string) => boolean;
}

function findClosingParen(str: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function validatePointerRegistry(): void {
  const jsNameByMethod = new Map<string, string>();
  for (const pointer of Object.values(DSL_POINTERS)) {
    for (const prop of pointer.properties) {
      if (prop.isMethod) {
        if (!prop.jsName) {
          console.warn(`[DSLParser] "${pointer.pointer}.${prop.propName}" is a method with no jsName -- it will not evaluate.`);
        } else if (jsNameByMethod.get(prop.propName) !== undefined && jsNameByMethod.get(prop.propName) !== prop.jsName) {
          console.warn(`[DSLParser] "${prop.propName}" maps to both "${jsNameByMethod.get(prop.propName)}" and "${prop.jsName}".`);
        } else {
          jsNameByMethod.set(prop.propName, prop.jsName);
        }
      } else if (!prop.fullOverride && !prop.targetKey) {
        console.warn(`[DSLParser] "${pointer.pointer}.${prop.propName}" has neither targetKey nor fullOverride -- it will not evaluate.`);
      }
    }
  }
}

// Regex substitutions from DSL_POINTERS: overrides before bare roots, then suffixes.
function buildTranslationMaps(): { pointerMap: Record<string, string>; scalarMap: Record<string, string> } {
  validatePointerRegistry();
  const pointerMap: Record<string, string> = {};
  const scalarMap: Record<string, string> = {};

  for (const pointer of Object.values(DSL_POINTERS)) {
    for (const prop of pointer.properties) {
      if (prop.fullOverride) {
        const pattern = prop.regexPattern || prop.propName;
        pointerMap[`@${pointer.pointer}\\.${pattern}`] = prop.fullOverride;
      }
    }
  }
  for (const pointer of Object.values(DSL_POINTERS)) {
    if (pointer.targetVar) pointerMap[`@${pointer.pointer}`] = pointer.targetVar;
  }

  // Longest suffix first (.MaxHP before .HP).
  const scalarEntries: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const pointer of Object.values(DSL_POINTERS)) {
    for (const prop of pointer.properties) {
      if (!prop.fullOverride && !prop.isMethod && prop.targetKey) {
        const key = `\\.${prop.regexPattern || prop.propName}`;
        if (!seen.has(key)) { seen.add(key); scalarEntries.push([key, prop.targetKey]); }
      }
    }
  }
  for (const [key, val] of Object.entries(DSL_PARSER_SCALAR_EXTRAS)) {
    if (!seen.has(key)) { seen.add(key); scalarEntries.push([key, val]); }
  }
  scalarEntries.sort((a, b) => b[0].length - a[0].length);
  for (const [key, val] of scalarEntries) scalarMap[key] = val;

  return { pointerMap, scalarMap };
}

const { pointerMap, scalarMap } = buildTranslationMaps();
const POINTER_RULES = Object.entries(pointerMap).map(([key, val]) => [new RegExp(key + '(?![A-Za-z0-9_])', 'gi'), val] as const);
const SCALAR_RULES = Object.entries(scalarMap).map(([key, val]) => [new RegExp(key, 'gi'), val] as const);

// '.BuffStacks(arg)' -> '.getBuffStacks("arg")', case-insensitive.
const METHOD_RULES: Array<{ pattern: RegExp; jsName: string }> = [];
for (const pointer of Object.values(DSL_POINTERS)) {
  for (const prop of pointer.properties) {
    const name = prop.propName.replace(/\(\)$/, '');
    if (prop.isMethod && prop.jsName && !METHOD_RULES.some(rule => rule.jsName === prop.jsName)) {
      METHOD_RULES.push({ pattern: new RegExp(`\\.${name}\\(([^)]+)\\)`, 'gi'), jsName: prop.jsName });
    }
  }
}

/** "@Namespace(Move Name)", allowing one level of nested parens. Groups: namespace, name. */
export const NAMESPACE_REF = /@([A-Za-z0-9_ ]+)\(((?:[^)(]+|\([^)(]*\))*)\)/g;

type CompiledMathFn = (ctx: unknown, equipper: string | undefined, statusMult: typeof getNegativeStatusMult) => number;

// "TRIGGER IF (cond)" -> its trigger ('ALWAYS' when none) and condition, outer parens dropped.
function splitRule(dslString: string): { triggerStr: string; conditionStr: string } {
  let triggerStr = 'ALWAYS';
  let conditionStr = 'true';
  if (dslString.includes(' IF ')) {
    const parts = dslString.split(' IF ');
    triggerStr = parts[0].trim() || 'ALWAYS';
    conditionStr = parts[1].trim();
  } else if (dslString.startsWith('IF ')) {
    conditionStr = dslString.substring(3).trim();
  } else {
    triggerStr = dslString.trim();
  }
  if (conditionStr.startsWith('(') && conditionStr.endsWith(')')) {
    conditionStr = conditionStr.substring(1, conditionStr.length - 1);
  }
  return { triggerStr, conditionStr };
}

// A condition's AND parts, opening up parenthesised groups and ALL(...).
function andParts(str: string): string[] {
  const s = str.trim();
  if (s.startsWith('(') && findClosingParen(s, 0) === s.length - 1) return andParts(s.slice(1, -1));
  if (/^ALL\(/i.test(s) && findClosingParen(s, 3) === s.length - 1) return DSLParser._splitArgs(s.slice(4, -1)).flatMap(andParts);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && (s.startsWith('&&', i) || s.startsWith(' AND ', i))) {
      parts.push(s.slice(start, i));
      i += s[i] === '&' ? 1 : 4;
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts.length > 1 ? parts.flatMap(andParts) : [s];
}

export const DSLParser = {
  _mathCache: {} as Record<string, CompiledMathFn>,

  _partCache: {} as Record<string, (ctx: unknown, equipper?: string) => boolean>,

  compile: (dslString: string): CompiledDSL | null => {
    if (!dslString) return null;
    const { triggerStr, conditionStr } = splitRule(dslString);

    let triggers: Array<{ event: string; modifiers: string[]; args: (string | number)[] }>;
    if (/^ANY\(/i.test(triggerStr) && triggerStr.endsWith(')')) {
      const inner = triggerStr.substring(4, triggerStr.length - 1);
      triggers = DSLParser._splitArgs(inner).map(t => DSLParser._parseTrigger(t));
    } else {
      triggers = [DSLParser._parseTrigger(triggerStr)];
    }

    return {
      triggers,
      evaluate: DSLParser._buildFunction(conditionStr)
    };
  },

  /** The rule's trigger, e.g. "OnCast[Self, @Hiyuki(Present Self 3)]"; 'ALWAYS' when it has none. */
  triggerOf: (dslString: string): string => splitRule(dslString).triggerStr,

  /** The AND parts of a rule's condition that are false here, as written. */
  failingParts: (dslString: string, ctx: unknown, equipper?: string): string[] =>
    andParts(splitRule(dslString).conditionStr).filter(part => {
      const fn = DSLParser._partCache[part] ??= DSLParser._buildFunction(part);
      return !fn(ctx, equipper);
    }),

  /** The moves a condition names as Self's last action, as written. */
  comboRefs: (conditionStr: string): string[] => {
    const refs = [...conditionStr.matchAll(/@Self\.PrevAction\s*==\s*(@[^(]+\((?:[^()]|\([^()]*\))*\)|"[^"]+")/gi)].map(m => m[1]);
    for (const m of conditionStr.matchAll(/@Self\.Follows\(/gi)) {
      const open = m.index + m[0].length - 1;
      refs.push(...DSLParser._splitArgs(conditionStr.slice(open + 1, findClosingParen(conditionStr, open))));
    }
    return refs;
  },

  /** "@Chisa(Rending Lunge)" or "\"Rover (Aero)_Unbound Flow\"" -> its mechanic key. */
  refKey: (ref: string): string => ref.trim().replace(/^@([^(]+)\((.*)\)$/, '$1_$2').replace(/^"|"$/g, ''),

  _parseTrigger: (str: string) => {
    let event = str;
    let modifiers: string[] = [];
    let args: (string | number)[] = [];

    const baseMatch = str.match(/^([A-Za-z]+)/);
    if (baseMatch) event = baseMatch[1];

    const argMatch = str.match(/\(([^)]+)\)/);
    if (argMatch) {
      args = argMatch[1].split(',').map(s => {
        const val = s.trim();
        const num = parseFloat(val);
        return isNaN(num) ? val : num;
      });
    }

    const modMatch = str.match(/\[(.*?)\]/);
    if (modMatch) {
      modifiers = modMatch[1].split(',').map(s => {
        let mStr = s.trim();
        // Must match TimelineEngine's castModifiers format.
        mStr = mStr.replace(NAMESPACE_REF, (_, p1, p2) => `@${p1}(${p2.trim()})`);
        return mStr.toLowerCase();
      });
    }

    return { event, modifiers, args };
  },

  _splitArgs: (str: string): string[] => {
    const result: string[] = [];
    let current = '';
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str[i];
      if (char === '(' || char === '[') depth++;
      else if (char === ')' || char === ']') depth--;
      else if (char === ',' && depth === 0) {
        result.push(current.trim());
        current = '';
        continue;
      }
      current += char;
    }
    if (current.trim()) result.push(current.trim());
    return result;
  },

  _resolveLogicalWrappers: (jsStr: string): string => {
    const wrappers = ['ANY', 'ALL', 'XOR', 'NOT'];
    let resolving = true;
    while (resolving) {
      resolving = false;
      for (const wrap of wrappers) {
        const search = wrap + '(';
        const startIdx = jsStr.toUpperCase().indexOf(search);
        if (startIdx !== -1) {
          const openParenIdx = startIdx + wrap.length;
          const endIdx = findClosingParen(jsStr, openParenIdx);
          if (endIdx !== -1) {
            const inner = jsStr.substring(openParenIdx + 1, endIdx);
            let resolved = '';
            const args = DSLParser._splitArgs(inner);

            if (wrap === 'ANY') resolved = '(' + args.join(' || ') + ')';
            else if (wrap === 'ALL') resolved = '(' + args.join(' && ') + ')';
            else if (wrap === 'NOT') resolved = '(!(' + inner + '))';
            else if (wrap === 'XOR') {
              resolved = args.length >= 2 ? `(Boolean(${args[0]}) !== Boolean(${args[1]}))` : '(false)';
            }

            jsStr = jsStr.substring(0, startIdx) + resolved + jsStr.substring(endIdx + 1);
            resolving = true;
            break;
          }
        }
      }
    }
    return jsStr;
  },

  // '@StatusMult(X, expr)' -> 'statusMult("X", (expr))'. Runs before the generic '@Name(...)' rule.
  _translateStatusMult: (jsStr: string): string => {
    const call = /@StatusMult\(/i;
    let found = call.exec(jsStr);
    while (found) {
      const open = found.index + found[0].length - 1;
      const close = findClosingParen(jsStr, open);
      if (close === -1) break;
      const [status = '', stacks = '0'] = DSLParser._splitArgs(jsStr.substring(open + 1, close));
      const statusName = status.trim().replace(/^["']|["']$/g, '');
      jsStr = `${jsStr.substring(0, found.index)}statusMult(${JSON.stringify(statusName)}, (${stacks.trim() || '0'}))${jsStr.substring(close + 1)}`;
      found = call.exec(jsStr);
    }
    return jsStr;
  },

  // Times are frames; .Cooldown() and .PermanentDuration are seconds.
  _translatePointers: (jsStr: string): string => {
    if (typeof jsStr !== 'string') return jsStr;
    let processing = true;
    while (processing) {
      const mathIdx = jsStr.toUpperCase().indexOf('MATH(');
      if (mathIdx !== -1) {
        const startSearch = mathIdx + 5;
        const closingIdx = findClosingParen(jsStr, mathIdx + 4);
        if (closingIdx !== -1) {
          const inner = jsStr.substring(startSearch, closingIdx);
          jsStr = jsStr.substring(0, mathIdx) + '(' + inner + ')' + jsStr.substring(closingIdx + 1);
        } else break;
      } else processing = false;
    }

    jsStr = DSLParser._translateStatusMult(jsStr);
    jsStr = jsStr.replace(/\bABS\b/gi, 'Math.abs');
    jsStr = jsStr.replace(/%(?!\s*[\d@a-zA-Z(_])/g, ' / 100');
    jsStr = jsStr.replace(NAMESPACE_REF, (_, p1, p2) => '"' + p1 + '_' + p2.trim() + '"');

    for (const [pattern, val] of POINTER_RULES) jsStr = jsStr.replace(pattern, val);

    const wrapQuotes = (arg: string) => {
      arg = arg.trim();
      return (arg.startsWith('"') || arg.startsWith("'")) ? arg : `"${arg}"`;
    };

    for (const { pattern, jsName } of METHOD_RULES) {
      jsStr = jsStr.replace(pattern, (_, p1) => `.${jsName}(${wrapQuotes(p1)})`);
    }

    for (const [pattern, val] of SCALAR_RULES) jsStr = jsStr.replace(pattern, val);
    return jsStr;
  },

  _buildFunction: (condStr: string) => {
    if (condStr === 'true') return () => true;
    let jsStr = condStr;
    jsStr = DSLParser._resolveLogicalWrappers(jsStr);
    jsStr = jsStr.replace(/([@A-Za-z0-9_.()]+)\s*==\s*([\d.]+)\.\.([\d.]+)/g, '($1 >= $2 && $1 <= $3)');
    jsStr = DSLParser._translatePointers(jsStr);
    jsStr = jsStr.replace(/\bNOT\b/g, '!').replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||');

    try {
      const compiledFn = new Function('ctx', 'equipper', 'statusMult', `return ${jsStr};`);
      return (ctx: unknown, equipper?: string) => {
        try {
          return compiledFn(ctx, equipper, getNegativeStatusMult);
        } catch (e) {
          console.error(`[DSLParser] Runtime evaluation error: "${condStr}"`, e);
          return false;
        }
      };
    } catch (e) {
      console.error(`[DSLParser] Compilation error: "${condStr}"`, e);
      return () => false;
    }
  },

  evaluateMath: (mathStr: string, ctx: unknown, equipper?: string): number => {
    if (!mathStr || typeof mathStr !== 'string') return parseFloat(mathStr) || 0;
    if (!DSLParser._mathCache[mathStr]) {
      const jsStr = DSLParser._translatePointers(mathStr);
      try {
        DSLParser._mathCache[mathStr] = new Function('ctx', 'equipper', 'statusMult', `return Number(${jsStr});`) as CompiledMathFn;
      } catch (e) {
        console.error(`[DSLParser] Error compiling math: "${mathStr}"`, e);
        return 0;
      }
    }
    try {
      return DSLParser._mathCache[mathStr](ctx, equipper, getNegativeStatusMult);
    } catch (e) {
      console.error(`[DSLParser] Error evaluating math: "${mathStr}"`, e);
      return 0;
    }
  }
};
