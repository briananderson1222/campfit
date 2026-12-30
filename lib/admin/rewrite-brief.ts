// The focus is the only instruction sent to the model. Free-form notes, the
// camp name, the current listing and the rest of the page stay out of it.
export const rewriteGoals = [
  'Lead with activities.',
  'Put the ages first.',
  'Highlight take-home projects.',
  'Shorten the description.',
] as const;

// Positive vocabulary check for short activity descriptions. Reject the whole
// passage on unknown words rather than dropping context (e.g. a negation).
const grammar = new Set(`a an the at by of on from in into for to and or with as
  campers camper kids children students they each their this camp will can get
  our your are is be through about during them it also while out up
  try learn explore practice take part join work use using how ages`.split(/\s+/));
const activities = new Set(`art arts painting paint drawing draw sculpture sculpt
  pottery wheel throwing hand-building clay glaze glazes glazing bowl home
  project projects make making build building design create crafts craft
  music play playing sing singing instrument instruments dance dancing
  acting theater theatre performance perform drama improv games game
  outdoor outdoors adventure nature hiking hike wildlife science experiments
  engineering robotics robots code coding programming technology math
  soccer baseball tennis swimming swim sports basketball volleyball gymnastics
  climbing skills team teamwork drills cooking cook baking bake reading writing
  hands-on activities activity new basic different fun creative
  develop techniques imagination creativity
  beginner beginners field ball flag football lacrosse running
  fitness yoga martial paddle paddling kayaking biking bike trails
  animals plants gardening garden water musical songs sounds guitar
  piano movement storytelling stories books stage performing visual
  photography printmaking sewing fashion digital animation video
  computer stem lego challenges`.split(/\s+/));

function words(text: string) {
  return text.toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? [];
}

export function supportedWording(quote: string, text: string) {
  if (!quote || !text || quote.length > 500 || text.length > 500) return false;
  const known = new Set(words(quote));
  const age = /\bages (?:[1-9]|1[0-8])(?: to |-)(?:[1-9]|1[0-8])\b/i;
  const range = quote.match(age)?.[0].toLowerCase();
  return [quote, text].every(value => {
    if (/[^A-Za-z0-9 .,-]/.test(value) || /[a-z]\.[a-z]/i.test(value)) return false;
    const withoutAge = range ? value.toLowerCase().replace(range, '') : value;
    if (/\d|\bages\b/i.test(withoutAge)) return false;
    const tokens = words(value);
    return tokens.some(word => activities.has(word)) &&
      tokens.every(word => grammar.has(word) || (known.has(word) && activities.has(word)));
  });
}
