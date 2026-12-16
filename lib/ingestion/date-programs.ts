// Explicitly reviewed identities. A change to a listing or source requires a new comparison.
export const programReader = 'program-dates-2027-v1';
const sources = {
  'Steamboat Springs': 'https://yampatika.org/camp-groups-session-information/',
  Littleton: 'https://www.denveraudubon.org/summer-camp',
  Granby: 'https://campchiefouray.org/Summer-Camps-Programs/Availability-Registration',
  'Wheat Ridge': 'https://avid4.com/expedition-camps',
  Golden: 'https://www.cmc.org/youth/adventure-camps/summer-adventure-camps-and-courses',
  Denver: 'https://www.denverartmuseum.org/en/summer-camps',
  'Woodland Park': 'https://www.campelim.com/winter',
};
const programs: [string, string, string, keyof typeof sources, string][] = [
  ['yampatika-yampatykes', 'Yampatika · Yampatykes', 'Yampatykes', 'Steamboat Springs', ''],
  ['yampatika-nature-explorers', 'Yampatika · Nature Explorers', 'Nature Explorers', 'Steamboat Springs', ''],
  ['yampatika-routt-finders', 'Yampatika · Routt Finders', 'Routt Finders', 'Steamboat Springs', ''],
  [
    'yampatika-wilderness-rangers',
    'Yampatika · Wilderness Rangers',
    'Wilderness Rangers',
    'Steamboat Springs',
    '',
  ],
  [
    'denver-audubon-full-day-nature-camp',
    'Denver Audubon – Full-day Nature Camp',
    'Full-day Nature Camp',
    'Littleton',
    '',
  ],
  [
    'denver-audubon-half-day-nature-camp',
    'Denver Audubon – Half-day Nature Camp',
    'Half-day Nature Camp',
    'Littleton',
    '',
  ],
  [
    'camp-chief-ouray-adventure-and-trekker',
    'Camp Chief Ouray • Adventure and Trekker',
    'Adventure and Trekker',
    'Granby',
    '',
  ],
  ['camp-chief-ouray-challenger', 'Camp Chief Ouray • Challenger', 'Challenger', 'Granby', ''],
  ['camp-chief-ouray-day-camp', 'Camp Chief Ouray • Day Camp', 'Day Camp', 'Granby', ''],
  [
    'camp-chief-ouray-leadership-training',
    'Camp Chief Ouray • Leadership Training',
    'Leadership Training',
    'Granby',
    '',
  ],
  ['ymca-camp-chief-ouray-granby', 'Camp Chief Ouray • Traditional', 'Traditional', 'Granby', ''],
  ['expedition-backpacking', 'Avid4 Expeditions • Backpacking', 'Backpacking', 'Wheat Ridge', ''],
  ['expedition-mountain-biking', 'Avid4 Expeditions • Mountain Biking', 'Mountain Biking', 'Wheat Ridge', ''],
  ['expedition-multi-sport', 'Avid4 Expeditions • Multi-Sport', 'Multi-Sport', 'Wheat Ridge', ''],
  ['expedition-river-trip', 'Avid4 Expeditions • River Trip', 'River Trip', 'Wheat Ridge', ''],
  ['expedition-rock-climbing', 'Avid4 Expeditions • Rock Climbing', 'Rock Climbing', 'Wheat Ridge', ''],
  ['art-around-the-world', 'Art Around the World', 'Art Around the World', 'Denver', '5-6'],
  ['art-and-nature-ages-5-6', 'Art and Nature (Ages 5-6)', 'Art and Nature', 'Denver', '5-6'],
  [
    'camp-elim-wonderland',
    'Camp Elim · Grade School Winter Wonderland',
    'Grade School Winter Wonderland',
    'Woodland Park',
    '',
  ],
  [
    'camp-elim-high-school',
    'Camp Elim · High School Winter Camp',
    'High School Winter Camp',
    'Woodland Park',
    '',
  ],
  [
    'camp-elim-snowball',
    'Camp Elim · Middle School Snowball Camp',
    'Middle School Snowball Camp',
    'Woodland Park',
    '',
  ],
  ['camp-elim-simulcamp', 'Camp Elim · Winter SimulCamp', 'Winter SimulCamp', 'Woodland Park', ''],
  [
    'colorado-mountain-club-advanced-rock-climbing',
    'Colorado Mountain Club – Advanced Rock Climbing',
    'Advanced Rock Climbing',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-backpacking-flat-tops-wilderness',
    'Colorado Mountain Club – Backpacking – Flat Tops Wilderness',
    'Backpacking - Flat Tops Wilderness',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-beginner-rock-climbing',
    'Colorado Mountain Club – Beginner Rock Climbing',
    'Beginner Rock Climbing',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-brainard-lake-hut-trip',
    'Colorado Mountain Club – Brainard Lake Hut Trip',
    'Brainard Lake Hut Trip',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-camp-out-kids',
    'Colorado Mountain Club – Camp Out Kids',
    'Camp Out Kids',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-fourteeners',
    'Colorado Mountain Club – Fourteeners',
    'Fourteeners - Alpine Hiking & Camping',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-fresh-air-friends',
    'Colorado Mountain Club – Fresh Air & Friends',
    'Fresh Air & Friends',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-intermediate-rock-climbing',
    'Colorado Mountain Club – Intermediate Rock Climbing',
    'Intermediate Rock Climbing',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-jr-mountain-explorers',
    'Colorado Mountain Club – Jr. Mountain Explorers',
    'Jr. Mountain Explorers',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-moab-adventure',
    'Colorado Mountain Club – Moab Adventure',
    'Moab Adventure - rock to river',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-mountain-explorers',
    'Colorado Mountain Club – Mountain Explorers',
    'Mountain Explorers',
    'Golden',
    '',
  ],
  [
    'colorado-mountain-club-mountain-leaders',
    'Colorado Mountain Club – Mountain Leaders',
    'Mountain Leaders',
    'Golden',
    '',
  ],
  ['creature-creations', 'Creature Creations', 'Creature Creations', 'Denver', '7-8'],
  [
    'denver-art-museum-art-starts-here',
    'Denver Art Museum – Art Starts Here!',
    'Art Starts Here!',
    'Denver',
    '5-6',
  ],
  [
    'denver-art-museum-patterns-everywhere',
    'Denver Art Museum – Patterns Everywhere',
    'Patterns Everywhere',
    'Denver',
    '5-6',
  ],
  ['fabrics-and-fashion', 'Fabrics and Fashion', 'Fabrics and Fashion', 'Denver', '9-11'],
];

const schools = [
  ['453/asbury', 'asbury-discovery-link-fee-based', 'Asbury', 'Asbury', 'Asbury'],
  ['458/bradley', 'bradley-discovery-link-fee-based-school-year-summer', 'Bradley', 'Bradley', 'Bradley'],
  ['461/c3', 'discovery-link-fee-based-school-year-summer-c3', 'C3', 'C3', 'C3'],
  [
    '467/dls-whiteman',
    'discovery-link-fee-based-school-year-summer-dls-whiteman',
    'Denver Language School (Whiteman)',
    'DLS - Whiteman',
    'DLS',
  ],
  [
    '456/upark',
    'discovery-link-fee-based-school-year-summer-upark',
    'University Park',
    'UPark',
    'University Park',
  ],
] as const;

export function dateProgram(url: string, area: string, slug: string, name: string) {
  if (area === 'boulder' && url === 'https://www.colorado.edu/sciencediscovery/summer-hub') {
    const grades = (['K-1', '2-3', '4-5', '6-8', '9-12'] as const).find(
      (group) =>
        name === 'CU Science Discovery · Grades ' + group &&
        slug === 'cu-science-discovery-grades-' + group.toLowerCase(),
    );
    if (grades) return { heading: name, city: 'Boulder', ages: grades, reader: 'cu' } as const;
  }
  if (area === 'denver') {
    if (
      slug === 'du-pass-summer-camp' &&
      name === 'DU P.A.S.S. Summer Camp' &&
      url === 'https://ritchiecenter.du.edu/sports/pass_camp'
    )
      return { heading: name, city: 'Denver', ages: '', reader: 'du' } as const;
    const school = schools.find(
      ([site, id, listing]) =>
        id === slug &&
        name === `DPS • ${listing} Discovery Link` &&
        url === 'https://dps.arux.app/child-care/3/discovery-link-fee-based-school-year-summer/site/' + site,
    );
    if (school)
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'dps',
        site: school[3],
        location: school[4],
      } as const;
  }
  const row = programs.find(
    ([id, listing, , city]) =>
      slug === id &&
      name === listing &&
      sources[city] === url &&
      area ===
        (city === 'Woodland Park' ? 'pikes-peak' : city === 'Steamboat Springs' ? 'yampa-valley' : 'denver'),
  );
  if (row) return { heading: row[2], city: row[3], ages: row[4] };
}
