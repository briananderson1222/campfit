-- AI observations from provider schedules. Source hashes cover the downloaded
-- HTML, including the linked day camp schedule. Only supplement unchanged
-- sessions. No claim, registration status or staff decision is modified.
-- When schedules vary by day the searchable range is their intersection.
-- Multi-track programs have no single searchable range.

-- Camp Chief Ouray • Day Camp (11 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Check in 8–9 AM and pick up 4–4:30 PM, Monday–Friday. Activities start at 9 AM.", "start": "9:00 AM", "end": "4:00 PM"}'::jsonb,
       'https://campchiefouray.org/Summer-Camps-Programs/Day-Camp',
       '3b85b294fa410db6ba2cbc6e7b945248d6c3c47e95db1ecc59aa155302a0afd5', '2026-12-14T02:37:48.763726+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Session A Cartoon · Ages 5–14','2027-06-07','2027-06-11'),
  ('Session B Olympics · Ages 5–14','2027-06-14','2027-06-18'),
  ('Session C Time Travel · Ages 5–14','2027-06-21','2027-06-25'),
  ('Session D Pirate · Ages 5–14','2027-06-28','2027-07-02'),
  ('Session E Western · Ages 5–14','2027-07-05','2027-07-09'),
  ('Session F Under the Sea · Ages 5–14','2027-07-12','2027-07-16'),
  ('Session G Music · Ages 5–14','2027-07-19','2027-07-23'),
  ('Session H Medieval · Ages 5–14','2027-07-26','2027-07-30'),
  ('Session I Spy · Ages 5–14','2027-08-02','2027-08-06'),
  ('Session J Dinosaur · Ages 5–14','2027-08-09','2027-08-13'),
  ('Session K TBD Theme - Limited Availability · Ages 5–14','2027-08-16','2027-08-20')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='camp-chief-ouray-day-camp' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Denver Museum of Nature and Science (9 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Full day 9 AM–3:30 PM. Check holiday dates with the museum.", "start": "9:00 AM", "end": "3:30 PM"}'::jsonb,
       'https://www.dmns.org/programs-and-events/science-camps/summer-science-camp/',
       'a083cf807c5ac7a961591bec3bf1ee8151aafe4416ddb664c29ffc6be22e1d25', '2026-12-14T02:34:28.457137+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Summer Science Camp · grades K–6','2027-06-01','2027-06-04'),
  ('Summer Science Camp · grades K–6','2027-06-07','2027-06-11'),
  ('Summer Science Camp · grades K–6','2027-06-14','2027-06-17'),
  ('Summer Science Camp · grades K–6','2027-06-21','2027-06-25'),
  ('Summer Science Camp · grades K–6','2027-06-28','2027-07-02'),
  ('Summer Science Camp · grades K–6','2027-07-12','2027-07-16'),
  ('Summer Science Camp · grades K–6','2027-07-19','2027-07-23'),
  ('Summer Science Camp · grades K–6','2027-07-26','2027-07-30'),
  ('Summer Science Camp · grades K–6','2027-08-02','2027-08-06')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='denver-museum-of-nature-and-science' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Cleo Parker Robinson International Summer Dance Institute (1 session)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "9 AM–3 PM", "start": "9:00 AM", "end": "3:00 PM"}'::jsonb,
       'https://cleoparkerdance.org/isdi/',
       'ea372406254dddbd1b5a7881b70fd2b958aea14fd9a354600215342e38a888d1', '2026-12-14T02:34:28.149405+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('STREAM theatre and dance · ages 9–15','2027-06-14','2027-06-18')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='cleo-parker-robinson-international-summer-dance-institute' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Cleo Parker Robinson International Summer Dance Institute (1 session)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "8:30 AM–3:30 PM", "start": "8:30 AM", "end": "3:30 PM"}'::jsonb,
       'https://cleoparkerdance.org/isdi/',
       'ea372406254dddbd1b5a7881b70fd2b958aea14fd9a354600215342e38a888d1', '2026-12-14T02:34:28.149405+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Introductory Youth Intensive · ages 9–15','2027-06-21','2027-06-25')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='cleo-parker-robinson-international-summer-dance-institute' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Young Americans Center (14 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "9:30 AM–3:30 PM Monday–Thursday. Friday ends at 2:30 PM. Supervised pickup is separate.", "start": "9:30 AM", "end": "2:30 PM"}'::jsonb,
       'https://yacenter.org/summer-camp/',
       'eca85320f884edccf251b9614b33d2f4392cbf63a8a3a282948ddd184077fa61', '2026-12-14T02:34:28.929957+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('International Towne · grades 6–7','2027-06-07','2027-06-11'),
  ('Junior Money Matters · grades 3–4','2027-06-07','2027-06-11'),
  ('Girls Can · grades 6–7','2027-06-14','2027-06-18'),
  ('Running Your Own Biz · grades 4–5','2027-06-14','2027-06-18'),
  ('Make it app’en · grades 6–8','2027-06-21','2027-06-25'),
  ('Young AmeriTowne · grades 5–6','2027-06-21','2027-06-25'),
  ('International Towne · grades 6–7','2027-06-28','2027-07-02'),
  ('Running Your Own Biz · grades 4–5','2027-06-28','2027-07-02'),
  ('Young AmeriTowne · grades 5–6','2027-07-06','2027-07-09'),
  ('Junior Money Matters · grades 3–4','2027-07-12','2027-07-16'),
  ('Just Start It · grades 5–6','2027-07-12','2027-07-16'),
  ('Make it app’en · grades 6–8','2027-07-19','2027-07-23'),
  ('Young AmeriTowne · grades 5–6','2027-07-19','2027-07-23'),
  ('Young AmeriTowne 2 · grades 6–7','2027-07-26','2027-07-30')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='young-americans-center-for-financial-education-young-ameritowne-internationaltow' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Annunciation Heights Family Camp (5 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Three-night family retreat. Confirm arrival and departure with the lodge."}'::jsonb,
       'https://www.annunciationheights.org/family-camps',
       '1639929e0fe27907d402a9aea48e6fca47458f5ede5bfbdade7f16e191279e01', '2026-12-14T02:34:27.874588+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Family Camp 1','2027-05-28','2027-05-31'),
  ('Family Camp 2','2027-07-04','2027-07-07'),
  ('Family Camp 3 · Grandparent track','2027-07-07','2027-07-10'),
  ('Family Camp 4','2027-08-01','2027-08-04'),
  ('Family Camp 5','2027-09-03','2027-09-06')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='annunciation-heights-catholic-camp' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- CU LYNX Camps (2 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Commuter weekdays 9 AM–4:30 PM. Commuter Plus runs 9 AM–8 PM with weekends. Residential also available. Confirm your track."}'::jsonb,
       'https://artsandmedia.ucdenver.edu/prospective-students/lynx-camps',
       '73c390e879f070b0cf3f513493be8efaccdffd2a100c15a5681f9e6ac7da24e5', '2026-12-14T02:34:27.986941+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Music Industry','2027-06-20','2027-07-02'),
  ('Animation, filmmaking and game art','2027-07-11','2027-07-23')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='cu-lynx-camps' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Montessori School of Denver Summer Camp (2 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Toddlers and first-year Primary meet 8:30–11:30 AM. Full days run 7:30 AM–3 PM. Confirm your track. Lunch Bunch is optional."}'::jsonb,
       'https://montessoridenver.org/student-life/summer-camp/',
       'd5d8baea6082dd838694243451b469d5c9b32a366da6b467b7e6ba51dea47e95', '2026-12-14T02:34:29.446789+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Toddler and Primary · no camp June 18','2027-06-14','2027-07-02'),
  ('Toddler and Primary','2027-07-12','2027-07-30')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='montessori-school-of-denver' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- The Urban Farm Summer Camp (8 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Full days run 9 AM–3 PM. Storybook Farm also offers 9 AM–noon for ages 4–5. Confirm your track."}'::jsonb,
       'https://www.theurbanfarm.org/summercamp',
       '2e6994fb6646f2095f3541ed6f8017c152f499a4ae8a4c24c4c48c4a382720fe', '2026-12-14T02:34:28.666137+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Vet Week 1','2027-06-07','2027-06-11'),
  ('Creepy Crawly 1','2027-06-14','2027-06-18'),
  ('Woolie Wonders 1','2027-06-21','2027-06-25'),
  ('Vet Week 2','2027-07-12','2027-07-16'),
  ('Woolie Wonders 2','2027-07-19','2027-07-23'),
  ('Creepy Crawly 2','2027-07-26','2027-07-30'),
  ('Vet Week 3','2027-08-02','2027-08-06'),
  ('Rodeo Round-up 2','2027-08-09','2027-08-13')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='urban-farm' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Swimming Simply (8 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Check your enrollment confirmation and welcome message for exact drop-off and pickup times at Moorhead."}'::jsonb,
       'https://swimmingsimply.com/camps/',
       '5ae51d9dcc4672cb6163838c6b3b687b148777b4a1dac79c1cf941560f4194f4', '2026-12-14T02:34:28.741010+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Moorhead · full day or AM/PM half day','2027-06-07','2027-06-11'),
  ('Moorhead · full day or AM/PM half day','2027-06-21','2027-06-25'),
  ('Moorhead · full day or AM/PM half day','2027-07-12','2027-07-16'),
  ('Moorhead · full day or AM/PM half day','2027-07-19','2027-07-23'),
  ('Moorhead · full day or AM/PM half day','2027-07-26','2027-07-30'),
  ('Moorhead · full day','2027-08-02','2027-08-06'),
  ('Moorhead · full day','2027-08-09','2027-08-13'),
  ('Moorhead · full day','2027-08-16','2027-08-20')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='swimming-simply' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Swimming Simply – Wheat Ridge (6 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Morning half day at Wheat Ridge. Check your enrollment confirmation and welcome message for arrival and pickup times."}'::jsonb,
       'https://swimmingsimply.com/camps/',
       '5ae51d9dcc4672cb6163838c6b3b687b148777b4a1dac79c1cf941560f4194f4', '2026-12-14T02:34:28.741010+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('Morning swim camp','2027-06-01','2027-06-04'),
  ('Morning swim camp','2027-06-07','2027-06-11'),
  ('Morning swim camp','2027-06-21','2027-06-25'),
  ('Morning swim camp','2027-07-12','2027-07-16'),
  ('Morning swim camp','2027-07-19','2027-07-23'),
  ('Morning swim camp','2027-07-26','2027-07-30')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='swimming-simply-wheat-ridge' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;

-- Gymtegrity (4 sessions)
INSERT INTO "SessionHours" (session,guidance,source,digest,observed)
SELECT s.id, '{"note": "Full-day and half-day options. Confirm hours in the Jackrabbit Parent Portal. Early and late care cost extra."}'::jsonb,
       'https://www.gymtegrity.com/gymnastics-camps',
       'adde570b41879edc7d1320b6a95e8926599994adfd8cbdc8786ad345bbb71b8d', '2026-12-14T02:34:28.332586+00:00'
FROM "Camp" c JOIN "CampSchedule" s ON s."campId"=c.id
JOIN (VALUES
  ('New Year Blast','2027-01-04','2027-01-04'),
  ('Polar Bear & Pajama Party','2027-02-26','2027-02-26'),
  ('Spring Break Adventure','2027-03-29','2027-04-02'),
  ('Spring Fling','2027-04-30','2027-04-30')
) original(label,first,last) ON s.label=original.label AND s."startDate"=original.first::date AND s."endDate"=original.last::date
WHERE c.slug='gymtegrity' AND c."communitySlug"='denver'
  AND c."directoryStatus"='PUBLISHED' AND c."archivedAt" IS NULL AND c."dataConfidence" <> 'VERIFIED'
  AND s."archivedAt" IS NULL AND s."startTime" IS NULL AND s."endTime" IS NULL
ON CONFLICT DO NOTHING;
