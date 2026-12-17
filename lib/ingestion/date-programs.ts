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

const registrationTables = [
  [
    'avid-4-adventure-central-park',
    'AVID 4 Adventure - Central Park',
    'Denver',
    'https://avid4.com/central-park-colorado-summer-camps',
    'Central Park',
  ],
  [
    'mountain-biking-camp',
    'Avid4 Golden – Mountain Biking',
    'Golden',
    'https://avid4.com/summer-camp/colorado-golden-2nd-7th-mountain-biking',
    'Golden',
  ],
  [
    'knight-school-buchanan-recreation-center',
    'The Knight School • Buchanan Recreation Center',
    'Evergreen',
    'https://tksdenver.jumbula.com/chess-camps',
    'The Buchanan Recreation Center',
  ],
  [
    'the-knight-school-denver',
    'The Knight School • Capitol Heights',
    'Denver',
    'https://tksdenver.jumbula.com/chess-camps',
    'Capitol Heights Presbyterian Church',
  ],
  [
    'knight-school-fitzmorris-recreation-center',
    'The Knight School • Fitzmorris Recreation Center',
    'Arvada',
    'https://tksdenver.jumbula.com/chess-camps',
    'Fitzmorris Recreation Center',
  ],
  [
    'knight-school-wulf-recreation-center',
    'The Knight School • Wulf Recreation Center',
    'Evergreen',
    'https://tksdenver.jumbula.com/chess-camps',
    'Wulf Recreation Center',
  ],
  [
    'camp-blue-sky',
    'Avid4 Blue Sky • 1 Week, Grades 1–2',
    'Evergreen',
    'https://avid4.com/summer-camp/colorado-mt-evans-1st-2nd',
    'Camp Blue Sky',
    '1st-2nd',
  ],
  [
    'avid4-blue-sky-mini-camp-3-4',
    'Avid4 Blue Sky • Mini Camp, Grades 3–4',
    'Evergreen',
    'https://avid4.com/summer-camp/colorado-blue-sky-3rd-4th-grade-mini-camp',
    'Camp Blue Sky',
    '3rd-4th',
  ],
  [
    '1-week-overnight-camp-co-camp-windy-peak-6th-8th-grade',
    'Avid4 Windy Peak • 1 Week, Grades 6–8',
    'Bailey',
    'https://avid4.com/summer-camp/colorado-windy-peak-6th-8th-one-week',
    'Camp Windy Peak',
    '6th-8th',
  ],
  [
    'avid4-golden-path2-overnights',
    'Avid4 Golden – Path2 Overnights',
    'Golden',
    'https://avid4.com/summer-camp/colorado-4th-6th-path2-overnights',
    'Golden',
  ],
  [
    'avid4-golden-girls-mountain-biking',
    'Avid4 Golden – Girls Mountain Biking',
    'Golden',
    'https://avid4.com/summer-camp/colorado-golden-4th-7th-mountain-biking-girls',
    'Golden',
  ],
  [
    'avid4-golden-girls-rock-climbing',
    'Avid4 Golden – Girls Rock Climbing',
    'Golden',
    'https://avid4.com/summer-camp/colorado-golden-4th-7th-rock-climbing-girls',
    'Golden',
  ],
  [
    '3-week-overnight-camp-co-camp-windy-peak-9th-12th-grade-leadership',
    'Avid4 Windy Peak • Leadership 3 Weeks, Grades 9–12',
    'Bailey',
    'https://avid4.com/summer-camp/colorado-windy-peak-leadership-9th-12th-three-week',
    'Camp Windy Peak',
    '9th-12th',
  ],
] as const;

const calendars = [
  [
    'denver-center-for-the-performing-arts',
    'Denver Center for the Performing Arts',
    'https://www.denvercenter.org/education/child-teen-acting-classes/',
    'https://storage.googleapis.com/dcpa/pdf/EDU%20Education/EDU27%20Summer%20Camp%20Calendar_V5.pdf',
    'View the Summer Camp Planning Calendar',
  ],
  [
    'denver-museum-of-nature-and-science',
    'Denver Museum of Nature and Science',
    'https://www.dmns.org/programs-and-events/science-camps/summer-science-camp/',
    'https://www.dmns.org/media/vl2jmrq1/summer-at-a-glance-2027.pdf',
    '2027 Summer At A Glance',
  ],
] as const;

const staticSchedules = [
  [
    'young-americans-center-for-financial-education-young-ameritowne-internationaltow',
    'Young Americans Center for Financial Education- Young AmeriTowne, InternationalTowne, YouthBiz, Money Matters',
    'Denver',
    'https://yacenter.org/summer-camp/',
  ],
  [
    'kent-denver-summer',
    'Kent Denver Summer',
    'Englewood',
    'https://www.kentdenver.org/summer/class-offerings',
  ],
  [
    'denver-equestrians-break-days',
    'Denver Equestrians Horse Day Camps',
    'Littleton',
    'https://www.denverequestrians.com/horse-camps',
  ],
  [
    'mile-high-animation-animation-workshop',
    'Mile High Animation – Animation Workshop',
    'Denver',
    'https://www.milehighanimation.com/digital-art-courses',
  ],
  ['denver-zoo-winter-safari', 'Denver Zoo • Winter Safari', 'Denver', 'https://denverzoo.org/safari-camps/'],
  [
    'montessori-school-of-denver',
    'Montessori School of Denver Summer Camp',
    'Denver',
    'https://montessoridenver.org/student-life/summer-camp/',
  ],
  [
    'dmns',
    'Denver Museum of Nature & Science School Break Camps',
    'Denver',
    'https://www.dmns.org/programs-and-events/science-camps/school-break-science-camps/',
  ],
  [
    'denver-botanic-gardens',
    'Denver Botanic Gardens',
    'Denver',
    'https://www.botanicgardens.org/education/children-family-programs/garden-camps-kids',
  ],
  [
    'denver-botanic-gardens-spring-and-sprout',
    'Denver Botanic Gardens – Spring and Sprout',
    'Littleton',
    'https://www.botanicgardens.org/education/children-family-programs/garden-camps-kids',
  ],
  [
    'denver-botanic-gardens-through-the-looking-glass',
    'Denver Botanic Gardens – Through the Looking Glass',
    'Denver',
    'https://www.botanicgardens.org/education/children-family-programs/garden-camps-kids',
  ],
  [
    'botanic-garden-camps',
    'Garden Camps at Chatfield Farms',
    'Littleton',
    'https://www.botanicgardens.org/education/children-family-programs/garden-camps-kids',
  ],
  [
    'life-on-the-farm-opea',
    'Life on the Farm',
    'Littleton',
    'https://www.botanicgardens.org/education/children-family-programs/garden-camps-kids',
  ],
  ['swimming-simply', 'Swimming Simply', 'Aurora', 'https://www.swimmingsimply.com/swim-camp'],
  [
    'swimming-simply-wheat-ridge',
    'Swimming Simply – Wheat Ridge',
    'Wheat Ridge',
    'https://www.swimmingsimply.com/swim-camp',
  ],
  [
    'wheat-ridge-martial-arts-school-break',
    'Wheat Ridge Martial Arts • School Break',
    'Wheat Ridge',
    'https://wheatridgema.com/upcoming-events-camps/',
  ],
  [
    'summer-camp',
    'Wheat Ridge Martial Arts • Summer Camp',
    'Wheat Ridge',
    'https://wheatridgema.com/upcoming-events-camps/',
  ],
  [
    'colvig-silver-camp-durango',
    'Colvig Silver Camps',
    'Durango',
    'https://www.colvigsilvercamps.com/dates-rates',
  ],
  [
    'camp-galileo-lowry',
    'Camp Galileo – Lowry',
    'Denver',
    'https://galileo-camps.com/our-camps/locations/denver-lowry-2/',
  ],
  [
    'sanborn-florissant',
    'Sanborn Western Camps',
    'Florissant',
    'https://www.sanbornwesterncamps.com/dates-rates',
  ],
  [
    'camp-granite-lake-mini-camp',
    'Camp Granite Lake – Mini-Camp',
    'Golden',
    'https://www.campgranitelake.com/dates-rates/',
  ],
  [
    'camp-granite-lake-traditional-camp',
    'Camp Granite Lake – Traditional Camp',
    'Golden',
    'https://www.campgranitelake.com/dates-rates/',
  ],
  [
    'annunciation-heights-base-camp',
    'Annunciation Heights • Base Camp',
    'Estes Park',
    'https://www.annunciationheights.org/youth-camps/base-camp',
  ],
  [
    'annunciation-heights-rustic-camp',
    'Annunciation Heights • Rustic Camp',
    'Estes Park',
    'https://www.annunciationheights.org/youth-camps/rustic-camp',
  ],
  [
    'jcc-winter-break',
    'JCC Denver School’s Out! Camp',
    'Denver',
    'https://www.jccdenver.org/camps/schools-out-camp/',
  ],
  [
    'curious-jane-aspen-academy',
    'Curious Jane – Aspen Academy',
    'Greenwood Village',
    'https://curiousjane.fun/camp/locations/aspen-academy-2027',
  ],
  ['cheley-colorado-camps', 'Cheley Colorado Camps', 'Estes Park', 'https://www.cheley.com/about/rates'],
] as const;

const catalogUrls = {
  lavner: 'https://www.lavnercampsandprograms.com/location/denver-co-summer-camps-tech-camps-stem-camps/',
  garage: 'https://artgaragedenver.com/summer-camp',
  tada: 'https://tadagymnastics.com/camps/',
  animation: 'https://www.milehighanimation.com/denverartsummercamp',
  soccer: 'https://fussbally.com/youth-summer-soccer-camps/',
} as const;
const catalogs = [
  ['university-denver', 'Camp Tech Revolution • Auraria', 'Denver', 'lavner', '', false],
  ['art-garage', 'The Art Garage • Summer Art Camps', 'Denver', 'garage', '', false],
  ['tada-gymnastics-highlands', 'Ta Da Camps', 'Denver', 'tada', 'Highlands', false],
  ['tada-gymnastics-broadway', 'Ta Da Gymnastics • Broadway', 'Englewood', 'tada', 'Broadway', false],
  [
    'tada-gymnastics-broadway-school-break',
    'Ta Da School’s Out • Broadway',
    'Englewood',
    'tada',
    'Broadway',
    true,
  ],
  [
    'tada-gymnastics-central-park-school-break',
    'Ta Da School’s Out • Central Park',
    'Denver',
    'tada',
    'Central Park',
    true,
  ],
  [
    'tada-gymnastics-highlands-school-break',
    'Ta Da School’s Out • Highlands',
    'Denver',
    'tada',
    'Highlands',
    true,
  ],
  ['mile-high-animation', 'Mile High Animation', 'Denver', 'animation', '', false],
  [
    'fussbally',
    'Fussbally Soccer • Northfield High School',
    'Denver',
    'soccer',
    'Northfield High School',
    false,
  ],
  ['fussbally-veterans-park', 'Fussbally Soccer • Veterans Park', 'Denver', 'soccer', 'Veterans Park', false],
  [
    'fussbally-westlands-park',
    'Fussbally Soccer • Westlands Park',
    'Greenwood Village',
    'soccer',
    'Westlands Park',
    false,
  ],
] as const;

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

/** Provider booking calendars CampFit follows on every scheduled run (holiday-calendar.ts). */
export const calendarPages = [
  'https://www.shredderski.com/holiday-camps',
  'https://aerialcirqueoverdenver.com/aerial-camps/',
  'https://aerialcirqueoverdenver.com/aerial-dance-summer-camp/',
];

export function dateProgram(url: string, area: string, slug: string, storedName: string) {
  // Match PUBLIC_NAME_SQL display spacing. The write guard still compares
  // the original database value, so an edit during the read cancels the write.
  const name = storedName.replace(/\s+/g, ' ').trim();
  if (area === 'boulder' && url === 'https://www.colorado.edu/sciencediscovery/summer-hub') {
    const grades = (['K-1', '2-3', '4-5', '6-8', '9-12'] as const).find(
      (group) =>
        name === 'CU Science Discovery · Grades ' + group &&
        slug === 'cu-science-discovery-grades-' + group.toLowerCase(),
    );
    if (grades) return { heading: name, city: 'Boulder', ages: grades, reader: 'cu' } as const;
  }
  if (
    area === 'northern-colorado' &&
    url === 'https://fcmod.org/museum-camps/' &&
    ((slug === 'fcmod-craft-and-create' && name === 'Craft and Create · Fort Collins Museum of Discovery') ||
      (slug === 'fcmod-museum-explorers' &&
        name === 'Museum Explorers Spring Break · Fort Collins Museum of Discovery'))
  )
    return { heading: name, city: 'Fort Collins', ages: '', reader: 'static', slug } as const;
  if (area === 'denver') {
    if (
      url === 'https://www.shredderski.com/holiday-camps' &&
      ((slug === 'shredder' && name === 'Shredder Denver • Winter Break') ||
        (slug === 'shredder-indoor-skiing' &&
          (name === 'Shredder Denver • School Days Off' || name === 'Shredder Denver • School Break Camps')))
    )
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'holiday',
        winter: slug === 'shredder',
      } as const;
    if (
      slug === 'aerial-cirque-over-denver' &&
      name === 'Aerial Cirque Over Denver' &&
      url === 'https://aerialcirqueoverdenver.com/aerial-camps/'
    )
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'momence',
        // Host, the Denver studio and its "Summer camp" tag in the page's booking widget.
        feed: { host: 45747, location: 40159, tags: [104986], titles: 'summer', site: 'DENVER' },
      } as const;
    if (
      slug === 'holiday-aerial-dance-camp' &&
      name === 'Holiday Aerial Dance Camp' &&
      url === 'https://aerialcirqueoverdenver.com/aerial-dance-summer-camp/'
    )
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'momence',
        // The same studio's "Holiday camp" and "Spring break camp" tags.
        feed: { host: 45747, location: 40159, tags: [143548, 105585], titles: 'breaks', site: 'DENVER' },
      } as const;
    if (
      slug === 'rocky-mountain-quilt-museum-kids-kamp' &&
      name === 'Rocky Mountain Quilt Museum Kids Kamp' &&
      url === 'https://www.rmqm.org/kids-kamp---general-description.htm'
    )
      return { heading: name, city: 'Golden', ages: '', reader: 'modules', slug } as const;

    if (slug === 'curious-jane' && name === 'Curious Jane' && url === 'https://curiousjane.fun/colorado/')
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'venues' as const,
        hubDigest: '19eba5b9a8f861aee3fabf13f786fe62ee04059f145e7a28c8b26dc5a265ae9b',
        linkLabel: 'view dates + register',
        // Aspen Academy in Greenwood Village has its own listing.
        venues: [
          {
            label: 'Montessori School of Denver',
            url: 'https://curiousjane.fun/camp/locations/msd-summer-camp/',
            linkIndex: 0,
            evidence: 'curious-jane-msd',
          },
          {
            label: 'Arise Church',
            url: 'https://curiousjane.fun/camp/locations/camp-arise-church-2027',
            linkIndex: 2,
            evidence: 'curious-jane-arise',
          },
        ],
      };
    if (
      slug === 'bluff-lake-camp' &&
      name === 'Bluff Lake Camp' &&
      url === 'https://www.blufflake.org/camp-1'
    )
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'calendar',
        format: 'html',
        seasonHeading: 'BLUFF LAKE SUMMER CAMP 2027 Information and Links',
        slug,
        documentUrl: 'https://www.blufflake.org/camp/dates-themes',
        label: 'Dates and Themes',
      } as const;
    const calendar = calendars.find(([id, listing, page]) => slug === id && name === listing && url === page);
    if (calendar)
      return {
        heading: name,
        city: 'Denver',
        ages: '',
        reader: 'calendar',
        slug,
        format: 'pdf',
        documentUrl: calendar[3],
        label: calendar[4],
      } as const;
    const table = registrationTables.find(
      ([id, listing, , page]) => slug === id && name === listing && url === page,
    );
    if (table)
      return {
        heading: name,
        city: table[2],
        ages: '',
        reader: 'table',
        venue: table[4],
        grades: table[5],
      } as const;
    const pinned = staticSchedules.find(
      ([id, listing, , page]) => slug === id && name === listing && url === page,
    );
    if (pinned) return { heading: name, city: pinned[2], ages: '', reader: 'static', slug } as const;
    const catalog = catalogs.find(
      ([id, listing, , source]) => slug === id && name === listing && url === catalogUrls[source],
    );
    if (catalog)
      return {
        heading: name,
        city: catalog[2],
        ages: '',
        reader: 'catalog',
        source: catalog[3],
        venue: catalog[4],
        school: catalog[5],
      } as const;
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
