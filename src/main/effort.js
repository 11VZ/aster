'use strict';
// "Auto" effort: picks low / medium / high / xhigh for each message from what is asked, so quick
// questions come back fast and hard tasks get more thinking. A local check (no extra request), and
// it always says why, so the sidebar can show the choice.
const LEVELS = ['low', 'medium', 'high', 'xhigh'];
const LABEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high' };

const SIGNALS = [
  { re: /\b(plan|planning|itinerary|strategy|roadmap|compare|comparison|versus|vs\.?|analy[sz]e|analysis|research|investigate|evaluate|assess|pros and cons|trade-?offs?|recommend(ation)?s?)\b/, points: 2, why: 'planning or analysis' },
  { re: /\b(code|coding|script|debug|bug|stack ?trace|function|algorithm|regex|sql|refactor|implement|api|wallpaper|feature|extension|css|javascript|python|html)\b/, points: 2, why: 'writing or fixing code' },
  { re: /\b(prove|proof|math|maths|calculate|calculation|equation|solve|derive|probability|statistics|optimi[sz]e|puzzle|logic)\b/, points: 2, why: 'math or reasoning' },
  { re: /\b(write|draft|rewrite|essay|article|report|story|cover letter|proposal|outline)\b/, points: 1, why: 'writing' },
  { re: /\b(step[- ]by[- ]step|in detail|detailed|thorough(ly)?|comprehensive|everything about|all the)\b/, points: 2, why: 'a detailed answer' },
];
const MULTI_STEP = /\b(and then|then|after that|afterwards|fill (out|in)|sign up|book|order|buy|find the (best|cheapest|fastest)|go through|for each|every|all of (them|these)|across|compare prices)\b/;
const SIMPLE_START = /^(what('?s| is| are)|who|when|where|which|is|are|does|do|did|can|could|how (many|much|old|long|tall|far)|define|meaning of|translate|convert)\b/;
const SMALL_TALK = /^(hi|hello|hey|yo|thanks|thank you|thx|ok(ay)?|cool|nice|great|good (morning|night)|lol)\b/;
const SETTINGS = /\b(dark mode|light mode|theme|accent|turn (on|off)|enable|disable|switch to|set (my|the)|change (my|the) (theme|accent|wallpaper|search engine|shortcut)|bookmark (this|it)|open settings|hide the|show the)\b/;

/**
 * text: the user's message; mode: 'ask' | 'agent'; attachments: content blocks (attachments.js).
 * Returns { effort, why }.
 */
function pickEffort({ text = '', mode = 'ask', attachments = [] } = {}) {
  const t = String(text).toLowerCase().trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  if (/\b(think (really |very )?hard|think deeply|ultrathink|very carefully|deep dive|take your time|be (very )?thorough)\b/.test(t)) return { effort: 'xhigh', why: 'you asked for careful thinking' };
  if (/\b(quick(ly)?|briefly|brief|tl;?dr|in one (word|line|sentence)|short answer|just (the|a) (number|name|answer))\b/.test(t) && words < 40) return { effort: 'low', why: 'you asked for a quick answer' };
  if (SMALL_TALK.test(t) && words <= 6) return { effort: 'low', why: 'small talk' };

  let score = 0;
  const reasons = [];
  for (const s of SIGNALS) if (s.re.test(t)) { score += s.points; reasons.push(s.why); }
  if (words > 250) { score += 2; reasons.push('a long, detailed request'); } else if (words > 60) score += 1;
  const docs = attachments.filter((b) => b.type === 'document').length;
  const files = docs + attachments.filter((b) => b.type === 'image').length + attachments.filter((b) => b.type === 'text' && /<(attached_file|linked_page)/.test(b.text || '')).length;
  if (docs) { score += 1; reasons.push('a PDF to read'); }
  if (files >= 3) { score += 1; reasons.push('several attachments'); }
  if (mode === 'agent' && MULTI_STEP.test(t)) { score += 2; reasons.push('a multi-step browser task'); }

  if (score === 0 && SETTINGS.test(t) && words <= 25) return { effort: 'low', why: 'a quick settings change' };
  if (score === 0 && SIMPLE_START.test(t) && words <= 20) return { effort: 'low', why: 'a simple question' };
  if (score <= 1 && /\b(summari[sz]e|summary|key (points|takeaways)|explain|what does this (page|say))\b/.test(t)) return { effort: 'medium', why: 'a summary or explanation' };

  const effort = score >= 5 ? 'xhigh' : score >= 2 ? 'high' : score >= 1 || words >= 12 ? 'medium' : 'low';
  const why = reasons[0] || (effort === 'low' ? 'a short request' : 'an everyday request');
  return { effort, why };
}

module.exports = { pickEffort, LEVELS, LABEL };
