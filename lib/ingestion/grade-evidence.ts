// A number in a school grade range does not establish an age in years.
// Only accept one complete, explicitly labelled grade band per citation.
const ORDINALS = ["kindergarten", "first", "second", "third", "fourth", "fifth", "sixth",
  "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
const token = `(?:pre[- ]?k|k|${ORDINALS.join("|")}|(?:1[0-2]|[1-9])(?:st|nd|rd|th)?)`;
// "1st - 6th Graders" names grades as plainly as "1st - 6th grade".
const gradeWord = "grad(?:es?|ers?)";
const range = new RegExp(String.raw`\b(${token})(?:\s+${gradeWord})?\s*(?:[-–—]|through|thru|to)\s*(${token})\b`, "gi");
const additionalGrade = new RegExp(String.raw`^\s*(?:${gradeWord}\s*)?(?:,|and|or|&|/|[-–—])\s*(?:(?:and|or)\s+)?(?:${gradeWord}\s+)?${token}\b`);
const precedingGrade = new RegExp(String.raw`\b${token}\s*(?:${gradeWord}\s*)?(?:,|and|or|&|/)\s*(?:${gradeWord}\s*)?$`);
const gradeContext = new RegExp(String.raw`\b(?:${gradeWord}|kindergarten|pre[- ]?k)\b|\bk\s*[-–—]`, "i");

function grade(word: string): number {
  if (word.startsWith("pre")) return -1;
  if (word === "k") return 0;
  return /^\d/.test(word) ? Number.parseInt(word, 10) : ORDINALS.indexOf(word);
}

export function gradeEvidenceMatches(
  excerpt: string, minGrade: number | null, maxGrade: number | null,
): boolean {
  const text = excerpt.toLowerCase().replace(/[*_]/g, "");
  if (!gradeContext.test(text)) return false;
  const bands = [...text.matchAll(range)];
  if (!bands.length) {
    const single = text.match(new RegExp(String.raw`^(?:entering |rising )?(?:grade )?(${token})(?: grade)?(?: only)?[.]?$`));
    return !!single && minGrade === maxGrade && grade(single[1]) === minGrade;
  }
  if (bands.length !== 1) return false;
  const [band] = bands;
  const before = text.slice(0, band.index);
  const after = text.slice(band.index! + band[0].length);
  if (!/\bgrades?\s*:?\s*$/.test(before) && !/^\s*grad(?:es?|ers?)\b/.test(after) &&
      !/^(?:pre[- ]?k|k|kindergarten)\b/.test(band[1])) return false;
  if (/\bages?\s*:?\s*$/.test(before) || /^\s*(?:years?|yrs?)\b/.test(after)) return false;
  if (additionalGrade.test(after) || precedingGrade.test(before)) return false;
  return grade(band[1]) === minGrade && grade(band[2]) === maxGrade;
}

export function citesGrades(excerpt: string): boolean {
  return gradeContext.test(excerpt);
}
