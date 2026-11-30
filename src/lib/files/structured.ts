/**
 * JSON EN XML → WERKBLAD
 *
 * Exports van andere leerprogramma's: flitskaart-apps (JSON), Teach2000 (.t2k), WRTS en
 * andere XML. We zoeken de lijst die het meest op woordparen lijkt: veel items met
 * minstens twee stukjes tekst ("term" + "definition", "question" + "answer", "a" + "b").
 */
import { guessTable } from '@/lib/table';
import { decodeXml, type Sheet } from './xlsx';

const isNumber = (s: string) => /^-?\d+([.,]\d+)?$/.test(s.trim());

/** Hoeveel rijen hebben minstens twee stukjes echte tekst (geen getallen)? */
const score = (rows: string[][]) => rows.filter((r) => r.filter((c) => c.trim() && !isNumber(c)).length >= 2).length;

/** Kopjes alleen houden als we ze herkennen ("term", "Frans", "answer"…); anders zijn het gewoon namen. */
function withHeader(header: string[], rows: string[][]): string[][] {
  return guessTable([header, ...rows]).headerRow === 0 ? [header, ...rows] : rows;
}

// ---------- JSON ----------

function scalar(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of ['text', 'value', 'word', 'name']) {
      const x = (v as Record<string, unknown>)[k];
      if (typeof x === 'string') return x;
    }
  }
  return null;
}

export function jsonToSheets(text: string): Sheet[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  let best: string[][] | null = null;
  let bestScore = 0;
  const offer = (rows: string[][], body: string[][]) => {
    const s = score(body);
    if (s > bestScore) {
      bestScore = s;
      best = rows;
    }
  };
  const visit = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        const keys: string[] = [];
        for (const o of v.slice(0, 500)) for (const [k, x] of Object.entries(o as object)) if (scalar(x) !== null && !keys.includes(k)) keys.push(k);
        const body = v.map((o) => keys.map((k) => scalar((o as Record<string, unknown>)[k]) ?? ''));
        if (keys.length >= 2) offer(withHeader(keys, body), body);
      } else if (v.length && v.every((x) => Array.isArray(x))) {
        const body = v.map((r) => (r as unknown[]).map((c) => scalar(c) ?? ''));
        offer(body, body);
      }
      for (const x of v.slice(0, 200)) visit(x, depth + 1);
      return;
    }
    const entries = Object.entries(v);
    if (entries.length >= 2 && entries.every(([, x]) => typeof x === 'string')) {
      const body = entries.map(([k, x]) => [k, x as string]);
      offer(body, body);
    }
    for (const [, x] of entries) visit(x, depth + 1);
  };
  visit(data, 0);
  return best ? [{ name: 'Lijst', rows: best }] : null;
}

// ---------- XML ----------

interface XNode {
  tag: string;
  children: XNode[];
  text: string;
}

function parseXml(xml: string): XNode {
  const root: XNode = { tag: '#root', children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(re)) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.tag === m[2]) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3]) {
      const node: XNode = { tag: m[3], children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decodeXml(m[6]);
  }
  return root;
}

function leaves(n: XNode, path: string, out: Map<string, string[]>) {
  if (!n.children.length) {
    const t = n.text.replace(/\s+/g, ' ').trim();
    if (t) out.set(path, [...(out.get(path) ?? []), t]);
    return;
  }
  for (const c of n.children) leaves(c, `${path}/${c.tag}`, out);
}

export function xmlToSheets(xml: string): Sheet[] | null {
  const root = parseXml(xml);
  let best: string[][] | null = null;
  let bestScore = 0;
  const visit = (n: XNode, depth: number) => {
    if (depth > 40) return;
    const byTag = new Map<string, XNode[]>();
    for (const c of n.children) byTag.set(c.tag, [...(byTag.get(c.tag) ?? []), c]);
    for (const group of byTag.values()) {
      if (group.length < 2) continue;
      const records = group.map((g) => {
        const out = new Map<string, string[]>();
        for (const c of g.children) leaves(c, c.tag, out);
        return out;
      });
      const cols: string[] = [];
      for (const r of records) for (const k of r.keys()) if (!cols.includes(k)) cols.push(k);
      if (cols.length < 2) continue;
      const body = records.map((r) => cols.map((c) => (r.get(c) ?? []).join(' / ')));
      const s = score(body);
      if (s > bestScore) {
        bestScore = s;
        best = withHeader(cols.map((c) => c.split('/').pop()!.replace(/^\w+:/, '')), body);
      }
    }
    for (const c of n.children) visit(c, depth + 1);
  };
  visit(root, 0);
  return best ? [{ name: 'Lijst', rows: best }] : null;
}
