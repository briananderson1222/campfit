// 2027 provider evidence, captured independently of CampFit's current rows.
// Each tuple gives the reviewed program label and inclusive month-day range.
// Update only after checking the entire schedule on the bound source again.
export const scheduleEvidence: Record<
  string,
  { digest: string; section?: string; sessions: [string, string, string][] }
> = {
  // Denver only. Each card identifies its rising grades for 2027–28.
  // Two ranges continue the same card's explicitly dated 2027 sequence.
  'young-americans-center-for-financial-education-young-ameritowne-internationaltow': {
    section: 'section.towne-explorer-slider',
    digest: '8789b3066a03b808c70fbe31fbd564e5b0ae3f1b2adaffbc0ad3b87d58735de3',
    sessions: [
      ['Girls Can · grades 6–7', '06-14', '06-18'],
      ['International Towne · grades 6–7', '06-07', '06-11'],
      ['International Towne · grades 6–7', '06-28', '07-02'],
      ['Junior Money Matters · grades 3–4', '06-07', '06-11'],
      ['Junior Money Matters · grades 3–4', '07-12', '07-16'],
      ['Just Start It · grades 5–6', '07-12', '07-16'],
      ['Make it app’en · grades 6–8', '06-21', '06-25'],
      ['Make it app’en · grades 6–8', '07-19', '07-23'],
      ['Running Your Own Biz · grades 4–5', '06-14', '06-18'],
      ['Running Your Own Biz · grades 4–5', '06-28', '07-02'],
      ['Young AmeriTowne · grades 5–6', '06-21', '06-25'],
      ['Young AmeriTowne · grades 5–6', '07-06', '07-09'],
      ['Young AmeriTowne · grades 5–6', '07-19', '07-23'],
      ['Young AmeriTowne 2 · grades 6–7', '07-26', '07-30'],
    ],
  },
  // Program weeks only. The 2027 course catalog excludes July 5–9.
  'kent-denver-summer': {
    digest: '8b16057173ba208a5c7a3d8c8fc6e4ea2a878fca07f0cac9cbcc336aeabeffcf',
    sessions: [
      ['Week 1 · Hours vary by program', '06-07', '06-11'],
      ['Week 2 · Hours vary by program', '06-14', '06-18'],
      ['Week 3 · Hours vary by program', '06-21', '06-25'],
      ['Week 4 · Hours vary by program', '06-28', '07-02'],
      ['Week 5 · Hours vary by program', '07-12', '07-16'],
      ['Week 6 · Hours vary by program', '07-19', '07-23'],
      ['Week 7 · Hours vary by program', '07-26', '07-30'],
    ],
  },
  // Linked planning calendars. The digest covers the original PDF bytes.
  'denver-center-for-the-performing-arts': {
    digest: '56d4d6363cdef6dc8db602a81f1bd431afd670dcf9134f5c64e5a6bdf58c5dfd',
    sessions: [
      ['Audition Intensive · Middle School', '06-14', '06-18'],
      ['Bright Lights of Broadway · Kindergarten & Grade 1', '06-14', '06-18'],
      ['Hamlet and Zombies! · Middle School', '06-14', '06-25'],
      ['Improv Showcase · High School', '06-14', '06-18'],
      ['Improv Showcase · Middle School', '06-14', '06-18'],
      ['Musical Theatre Showcase · High School', '06-14', '06-25'],
      ['Stage & Screen Acting Camp · Grades 2-5', '06-14', '06-18'],
      ['Young Artist Company: Charlotte’s Web · Grades 4-5', '06-14', '06-25'],
      ['Young Artist Company: Mo Willems Live! · Grades 2-3', '06-14', '06-25'],
      ['Broadway Bound Musical Theatre Showcase · Middle School', '06-21', '07-02'],
      ['Improv Showcase · High School', '06-21', '06-25'],
      ['Improv Showcase · Middle School', '06-21', '06-25'],
      ['Once Upon a Stage · Kindergarten & Grade 1', '06-21', '06-25'],
      ['Young Artist Company: Jellicle Cats! · Grades 4-5', '06-21', '07-02'],
      ['Young Artist Company: Penelope Rex’s Big Adventure · Grades 2-3', '06-21', '07-02'],
      ['Spotlight on Mo Willems · Kindergarten & Grade 1', '06-28', '07-02'],
      ['The Actor’s Toolbox · Middle School', '06-28', '07-02'],
      ['The Broadway Lab: Musical Theatre Intensive · High School', '06-28', '07-02'],
      ['Broadway Bound Musical Theatre Showcase · Middle School', '07-12', '07-23'],
      ['Broadway Stars · Kindergarten & Grade 1', '07-12', '07-16'],
      ['Matilda the Musical Jr. · Middle School', '07-12', '07-30'],
      ['Musical Madness · Grades 1-5', '07-12', '07-23'],
      ['The Craft of Acting · High School', '07-12', '07-16'],
      ['The Stinky Cheese Man and Other Fairly Stupid Tales · Middle School', '07-12', '07-23'],
      ['Animals Take the Stage! · Kindergarten & Grade 1', '07-19', '07-23'],
      ['Shakespeare’s As You Like It: A Golden Age Musical Mash-Up! · High School', '07-19', '07-30'],
      ['Voice Over Intensive · Middle School', '07-19', '07-23'],
      ['Audition Intensive · High School', '07-26', '07-30'],
      ['Broadway Summer Showcase · Grades 2-5', '07-26', '07-30'],
      ['Improv Showcase · Middle School', '07-26', '07-30'],
      ['Short Film Studio · High School', '07-26', '07-30'],
      ['The Actor’s Toolbox · Middle School', '07-26', '07-30'],
      ['Where the Wild Things Play · Kindergarten & Grade 1', '07-26', '07-30'],
    ],
  },
  'denver-museum-of-nature-and-science': {
    digest: '41437ac1a6c29ceeee7eb25c87fd5816c80157d3caaa19f04897a202f51fd1b2',
    sessions: [
      ['Summer Science Camp · grades K–6', '06-01', '06-04'],
      ['Summer Science Camp · grades K–6', '06-07', '06-11'],
      ['Summer Science Camp · grades K–6', '06-14', '06-17'],
      ['Summer Science Camp · grades K–6', '06-21', '06-25'],
      ['Summer Science Camp · grades K–6', '06-28', '07-02'],
      ['Summer Science Camp · grades K–6', '07-12', '07-16'],
      ['Summer Science Camp · grades K–6', '07-19', '07-23'],
      ['Summer Science Camp · grades K–6', '07-26', '07-30'],
      ['Summer Science Camp · grades K–6', '08-02', '08-06'],
    ],
  },
  // Body module with a column per session. Includes Traverse's prepared text.
  'rocky-mountain-quilt-museum-kids-kamp': {
    digest: '54d8f89b7205281e898312f0446ddf6f527de3b19749a9b9067fc2a92ccb1d31',
    sessions: [
      ['Project Kamp', '06-02', '06-04'],
      ['Base Kamp', '06-07', '06-11'],
      ['Base Kamp', '06-14', '06-18'],
      ['Beyond the Basics', '06-28', '06-30'],
      ['Base Kamp', '07-12', '07-16'],
    ],
  },
  // Static HTML schedules. The digest covers the normalized document.
  'curious-jane-msd': {
    digest: '1000d79f548cb8ece08dc369b32eb505638f4a44a75e9238a95b59a71d1a88bb',
    sessions: [
      ['Montessori School of Denver', '06-14', '06-17'],
      ['Montessori School of Denver', '06-21', '06-25'],
      ['Montessori School of Denver', '06-28', '07-02'],
      ['Montessori School of Denver', '07-12', '07-16'],
      ['Montessori School of Denver', '07-19', '07-23'],
      ['Montessori School of Denver', '07-26', '07-30'],
    ],
  },
  'curious-jane-arise': {
    digest: 'c060d0b4f05d5a8347492dafa55f7cb341dab66dbd587567ac83d464696ddde9',
    sessions: [
      ['Arise Church', '06-28', '07-02'],
      ['Arise Church', '07-06', '07-09'],
      ['Arise Church', '07-12', '07-16'],
      ['Arise Church', '07-19', '07-23'],
      ['Arise Church', '07-26', '07-30'],
      ['Arise Church', '08-02', '08-06'],
    ],
  },
  // Only the camper grid. The adjacent junior counselor sessions have distinct dates.
  'bluff-lake-camp': {
    digest: 'af6fb9b402e968514662cb174a85ec589efdb89dfe34207b3236083e00251f36',
    sessions: [
      ['Future Scientists', '06-07', '06-11'],
      ['Colorado Wildlife', '06-14', '06-18'],
      ['Outdoor Skills', '06-21', '06-25'],
      ['Legends and Lore', '06-28', '07-02'],
      ['Future Scientists', '07-12', '07-16'],
      ['Colorado Wildlife', '07-19', '07-23'],
      ['Outdoor Skills', '07-26', '07-30'],
      ['Legends and Lore', '08-02', '08-06'],
      ['Best of Bluff Lake', '08-09', '08-13'],
      ['Best of Bluff Lake', '08-16', '08-20'],
    ],
  },
  // Individual break days only. Excludes summer programs and Stop Motion.
  'denver-equestrians-break-days': {
    digest: '5efe36dd748714582c1125bdf11ba48b2536656b1750b1d6aa074f2fb37f43d8',
    sessions: [
      ['Horse day camp · January 4', '01-04', '01-04'],
      ['Horse day camp · Feb 15', '02-15', '02-15'],
      ['Horse day camp · March 15', '03-15', '03-15'],
      ['Horse day camp · March 16', '03-16', '03-16'],
      ['Horse day camp · March 17', '03-17', '03-17'],
      ['Horse day camp · March 18', '03-18', '03-18'],
      ['Horse day camp · March 19', '03-19', '03-19'],
      ['Horse day camp · March 22', '03-22', '03-22'],
      ['Horse day camp · March 23', '03-23', '03-23'],
      ['Horse day camp · March 24', '03-24', '03-24'],
      ['Horse day camp · March 25', '03-25', '03-25'],
      ['Horse day camp · March 26', '03-26', '03-26'],
    ],
  },
  'mile-high-animation-animation-workshop': {
    digest: 'ebd8e7835fd0c66c73ac61251fed299509962590ea767e6ee6a95a7efd3dae42',
    sessions: [
      ['Animation Workshop!', '01-04', '01-04'],
      ['Animation Workshop!', '02-26', '02-26'],
    ],
  },
  'denver-zoo-winter-safari': {
    digest: '74714b8530a7dc4e5dc2a84224f301d0b3487a90b2b750915e0feb7463f59aa4',
    sessions: [['Critter Kids', '01-04', '01-04']],
  },
  'montessori-school-of-denver': {
    digest: 'c2a4cd9e85c044e4c9a64e56106a4af5e15aed499e1887c80dda2f0c38d82b47',
    sessions: [
      ['Toddler and Primary · no camp June 18', '06-14', '07-02'],
      ['Toddler and Primary', '07-12', '07-30'],
      ['Elementary theater · no camp June 18', '06-14', '06-25'],
      ['Intro to Elementary', '07-19', '07-30'],
    ],
  },
  'fcmod-craft-and-create': {
    digest: '0cd889a6dff0c11df30f585c866adafec279791415534a147fe122b4a0dd010f',
    sessions: [
      ['Craft and Create', '01-04', '01-04'],
      ['Craft and Create', '02-12', '02-12'],
    ],
  },
  'fcmod-museum-explorers': {
    digest: '0cd889a6dff0c11df30f585c866adafec279791415534a147fe122b4a0dd010f',
    sessions: [['Museum Explorers Spring Break', '03-15', '03-19']],
  },
  // The December camps on this page precede the 2027 spring break.
  dmns: {
    digest: 'bdf35928f5882244f44af216a0eacfd5edd90343d8720bc71929afc5a1507dda',
    sessions: [['Spring Break Science Camp', '03-29', '04-02']],
  },

  'denver-botanic-gardens': {
    digest: 'ed935570f4759951143d014330d667660622c0f6ba87033bd6406df628771acd',
    sessions: [
      ['Cultivate Curiosity', '06-21', '06-25'],
      ['Cultivate Curiosity', '07-12', '07-16'],
      ['Cultivate Curiosity', '07-26', '07-30'],
      ['Ed-ventures in Gardening', '06-14', '06-17'],
      ['Ed-ventures in Gardening', '06-28', '07-02'],
      ['Ed-ventures in Gardening', '07-19', '07-23'],
      ['Rooted in Wellness', '08-02', '08-06'],
    ],
  },
  'denver-botanic-gardens-spring-and-sprout': {
    digest: 'ed935570f4759951143d014330d667660622c0f6ba87033bd6406df628771acd',
    sessions: [['Spring and Sprout', '03-22', '03-26']],
  },
  'denver-botanic-gardens-through-the-looking-glass': {
    digest: 'ed935570f4759951143d014330d667660622c0f6ba87033bd6406df628771acd',
    sessions: [['Through the Looking Glass', '03-29', '04-02']],
  },
  'botanic-garden-camps': {
    digest: 'ed935570f4759951143d014330d667660622c0f6ba87033bd6406df628771acd',
    sessions: [
      ['Tiny and Mighty', '06-21', '06-25'],
      ['Tiny and Mighty', '07-12', '07-16'],
      ['Tiny and Mighty', '07-26', '07-30'],
    ],
  },
  'life-on-the-farm-opea': {
    digest: 'ed935570f4759951143d014330d667660622c0f6ba87033bd6406df628771acd',
    sessions: [
      ['Life on the Farm', '06-14', '06-17'],
      ['Life on the Farm', '06-28', '07-02'],
      ['Life on the Farm', '07-19', '07-23'],
    ],
  },
  'swimming-simply': {
    section: 'section#summer-schedule',
    digest: '0b135c6da106badf7148500aacc7c1ce1037f2712bb0430b17cbd004befafc99',
    sessions: [
      ['Moorhead · full day', '08-02', '08-06'],
      ['Moorhead · full day', '08-09', '08-13'],
      ['Moorhead · full day', '08-16', '08-20'],
      ['Moorhead · full day or AM/PM half day', '06-07', '06-11'],
      ['Moorhead · full day or AM/PM half day', '06-21', '06-25'],
      ['Moorhead · full day or AM/PM half day', '07-12', '07-16'],
      ['Moorhead · full day or AM/PM half day', '07-19', '07-23'],
      ['Moorhead · full day or AM/PM half day', '07-26', '07-30'],
    ],
  },
  'swimming-simply-wheat-ridge': {
    section: 'section#summer-schedule',
    digest: '0b135c6da106badf7148500aacc7c1ce1037f2712bb0430b17cbd004befafc99',
    sessions: [
      ['Morning swim camp', '06-01', '06-04'],
      ['Morning swim camp', '06-07', '06-11'],
      ['Morning swim camp', '06-21', '06-25'],
      ['Morning swim camp', '07-12', '07-16'],
      ['Morning swim camp', '07-19', '07-23'],
      ['Morning swim camp', '07-26', '07-30'],
    ],
  },
  'wheat-ridge-martial-arts-school-break': {
    digest: '40f322d748407f6d766b7bfe9c4588ced58b41d7f563fbbc0225f7ad657c48c3',
    sessions: [
      ['Beach Games', '02-12', '02-12'],
      ['Fort Wars', '01-05', '01-05'],
      ['Real Life Board Games and Lego', '01-04', '01-04'],
      ['Secret Agent Spy', '02-15', '02-15'],
      ['Snow Day', '01-18', '01-18'],
    ],
  },
  'summer-camp': {
    digest: '40f322d748407f6d766b7bfe9c4588ced58b41d7f563fbbc0225f7ad657c48c3',
    sessions: [
      ['Summer camp', '06-07', '06-11'],
      ['Summer camp', '06-14', '06-18'],
      ['Summer camp', '06-21', '06-25'],
      ['Summer camp', '07-19', '07-23'],
      ['Summer camp', '07-26', '07-30'],
      ['Summer camp', '08-02', '08-06'],
    ],
  },
  'colvig-silver-camp-durango': {
    digest: '7beffe4f6553c084df851ac23b89eada9a95572d2926a224d67f713a117c43b0',
    sessions: [
      ['Homestead · grades 2–4', '06-12', '06-25'],
      ['Homestead · grades 2–4', '06-27', '07-10'],
      ['Homestead · grades 2–4', '07-15', '07-28'],
      ['Homestead · grades 2–4', '07-30', '08-12'],
      ['Outpost · grades 8–10', '06-12', '07-10'],
      ['Outpost · grades 8–10', '07-15', '08-12'],
      ['Pathfinding · grades 10–11', '06-12', '07-10'],
      ['Pathfinding · grades 10–11', '07-15', '08-12'],
      ['Silver Saddle and Silver Spruce · grades 5–7', '06-12', '07-10'],
      ['Silver Saddle and Silver Spruce · grades 5–7', '07-15', '08-12'],
    ],
  },
  'camp-galileo-lowry': {
    digest: '6ad7e05b4fa78f81aa9d584baa0f767e5903fdd23e9c859728a018aad0f9cc2e',
    sessions: [
      ['Lowry · Check grades by week', '06-07', '06-11'],
      ['Lowry · Check grades by week', '06-14', '06-17'],
      ['Lowry · Check grades by week', '06-21', '06-25'],
      ['Lowry · Check grades by week', '06-28', '07-02'],
      ['Lowry · Check grades by week', '07-06', '07-09'],
      ['Lowry · Check grades by week', '07-12', '07-16'],
      ['Lowry · Check grades by week', '07-19', '07-23'],
      ['Lowry · Check grades by week', '07-26', '07-30'],
    ],
  },
  'sanborn-florissant': {
    digest: '7dcb647d0b535f9187766b587f14613bcf2fc5ed46f9795a26ccbea5d14fab51',
    sessions: [
      ['Big Spring Ranch for Boys · Ages 9–17', '06-06', '07-06'],
      ['Big Spring Ranch for Boys · Ages 9–17', '07-10', '08-09'],
      ['High Trails Ranch for Girls · Ages 9–17', '06-06', '07-06'],
      ['High Trails Ranch for Girls · Ages 9–17', '07-10', '08-09'],
      ['Sanborn Junior · Ages 8–10', '06-06', '06-20'],
      ['Sanborn Junior · Ages 8–10', '06-22', '07-06'],
      ['Sanborn Junior · Ages 8–10', '07-10', '07-24'],
      ['Sanborn Junior · Ages 8–10', '07-26', '08-09'],
    ],
  },
  'camp-granite-lake-mini-camp': {
    digest: '30c9b00b37d7c56ceec7d04a9e29b1f8c16f373dff0f4e95cba29dc10d38b39a',
    sessions: [
      ['Mini-Camp 1 · Entering grades 2–5', '07-26', '07-31'],
      ['Mini-Camp 2 · Entering grades 2–5', '08-02', '08-07'],
      ['Mini-Camp 3 · Entering grades 2–5', '08-09', '08-14'],
    ],
  },
  'camp-granite-lake-traditional-camp': {
    digest: '30c9b00b37d7c56ceec7d04a9e29b1f8c16f373dff0f4e95cba29dc10d38b39a',
    sessions: [
      ['Traditional 1 · Entering grades 3–10', '06-14', '07-03'],
      ['Traditional 2 · Entering grades 3–10', '07-05', '07-24'],
      ['Traditional 3 · Entering grades 3–11', '07-26', '08-14'],
    ],
  },
  'annunciation-heights-base-camp': {
    digest: '37ea09750d75939a9d2852ada73e81183ce04eb795df74d64ab126ffe5805bb3',
    sessions: [
      ['Boys Base Camp', '06-13', '06-18'],
      ['Boys Base Camp', '06-27', '07-02'],
      ['Boys Base Camp', '07-18', '07-23'],
      ['Girls Base Camp', '06-20', '06-25'],
      ['Girls Base Camp', '07-11', '07-16'],
      ['Girls Base Camp', '07-25', '07-30'],
    ],
  },
  'annunciation-heights-rustic-camp': {
    digest: '84a140f5bc3446763fea9e385426b70b17f22d2a8028640eda493ed35d5cdbc6',
    sessions: [
      ['Boys Rustic Camp', '06-20', '06-25'],
      ['Boys Rustic Camp', '07-11', '07-16'],
      ['Boys Rustic Camp', '07-25', '07-30'],
      ['Girls Rustic Camp', '06-13', '06-18'],
      ['Girls Rustic Camp', '06-27', '07-02'],
      ['Girls Rustic Camp', '07-18', '07-23'],
    ],
  },
  'jcc-winter-break': {
    digest: 'd0028df3a532798c0e409e7077e80f2bd215d38d63d1ff9e566f27fbd220427d',
    sessions: [
      ['School’s Out Day', '01-04', '01-04'],
      ['School’s Out Day', '02-15', '02-15'],
      ['School’s Out Day', '02-26', '02-26'],
      ['Spring Break Camp', '03-29', '04-02'],
    ],
  },
  'curious-jane-aspen-academy': {
    digest: '66daeb123b88617d1c61916716ca6f08b1f23a9e2b0c7dc02b7b71ddc74e4d2a',
    sessions: [
      ['Charm Bar or Tinker Thinker', '07-26', '07-30'],
      ['Craft Party or Rainbow Lab', '07-12', '07-16'],
      ['Mythical Creatures or Spa Sleepover Party', '07-19', '07-23'],
    ],
  },
  'cheley-colorado-camps': {
    digest: '9f66876f38228115cb95379bf2cd9889a0064c2b0f7ee0c5d8136cfbbd712f52',
    sessions: [
      ['First term · ages 9–17', '06-15', '07-11'],
      ['Quarter B-4 · ages 8–10', '08-10', '08-14'],
      ['Second term · ages 9–17', '07-13', '08-08'],
    ],
  },
};
