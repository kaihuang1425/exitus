/**
 * Names for the simulated guests: made up, old-fashioned and harmless, chosen from the run itself so
 * the same ghost keeps the same name on the reel and on its stone.
 */
const FIRST = [
  'Agatha', 'Barnaby', 'Clementine', 'Desmond', 'Edith', 'Felix', 'Greta', 'Horace', 'Ida', 'Jasper',
  'Kit', 'Lavinia', 'Mabel', 'Nell', 'Otto', 'Prudence', 'Quentin', 'Rosalind', 'Silas', 'Tabitha',
  'Ulric', 'Vera', 'Winifred', 'Ambrose', 'Beatrix', 'Cornelius', 'Dorothea', 'Ezra', 'Florence', 'Gideon',
  'Hazel', 'Ignatius', 'Juniper', 'Leopold', 'Marigold', 'Norbert', 'Ottilie', 'Percival', 'Rufus', 'Sybil',
];
const LAST = [
  'Thornbury', 'Wickham', 'Ashdown', 'Hollins', 'Fenwick', 'Larkspur', 'Moss', 'Quill', 'Crane', 'Vane',
  'Pennyworth', 'Fogg', 'Marsh', 'Lantern', 'Bellweather', 'Hawthorne', 'Inkwell', 'Merriweather', 'Nightingale', 'Oakes',
  'Pebble', 'Ravensworth', 'Sallow', 'Tumble', 'Underhill', 'Wren', 'Yarrow', 'Bramble', 'Candlewick', 'Duskin',
];

const hash = (n: number) => {
  let h = (n ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};

/** A stable name for ghost `i` of a run, keyed by where the fire started so each run has its own guests. */
export function guestName(i: number, runKey: number): string {
  const h = hash(i * 7919 + runKey * 104729);
  return `${FIRST[h % FIRST.length]} ${LAST[(h >>> 8) % LAST.length]}`;
}
