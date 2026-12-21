import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { directory } from "@/lib/communities";

type Session = { label: string; startDate: string; endDate: string; startTime?: string; endTime?: string;
  earlyDropOff?: string; latePickup?: string; price?: { amount: number; unit: string; label: string } };
type Listing = { provider: string; site: string; communitySlug: string; slug: string; url: string; calendar: string;
  checkedOn: string; city: string; state: string; address: string; zip?: string; note: string; description: string; campType: string;
  minAge?: number; maxAge?: number; minGrade?: number; maxGrade?: number; datesPending?: true; sessions: Session[] };

const read = <T>(path: string): T => JSON.parse(readFileSync(join(process.cwd(), path), "utf8"));
const listings = read<Listing[]>("data/sessions/austin-2027.json");
const bySlug = (slug: string) => listings.find(l => l.slug === slug)!;
const dates = (l: Listing) => l.sessions.map(s => [s.startDate, s.endDate]);
const leads = read<{ name: string; websiteUrl: string }[]>("data/discovery/austin-camp-programs.json");
const DATE = /^2027-\d{2}-\d{2}$/;
const TIME = /^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/;

describe("Austin 2027 sessions", () => {
  it("ties every listing to an Austin discovery lead with a unique evergreen slug", () => {
    const sites = new Map(leads.map(l => [l.name, l.websiteUrl]));
    for (const l of listings) {
      expect(sites.get(l.provider), l.slug).toBe(l.site);
      expect(l).toMatchObject({ communitySlug: "austin", state: "TX", checkedOn: "2026-12-20" });
      expect(directory.includes("austin", l.city), l.city).toBe(true);
      expect(l.slug).toMatch(/^austin-[a-z0-9-]+$/);
      expect(l.slug).not.toMatch(/20\d\d/);
      expect(l.url).toMatch(/^https:\/\//);
      expect(l.calendar).toMatch(/^https:\/\//);
      expect(l.note.length).toBeGreaterThan(40);
    }
    expect(new Set(listings.map(l => l.slug)).size).toBe(listings.length);
  });

  it("keeps real 2027 date ranges and well-formed times and prices", () => {
    for (const l of listings) {
      // Only an explicit pending flag may leave a listing without sessions.
      expect(l.sessions.length === 0, l.slug).toBe(l.datesPending === true);
      if ("datesPending" in l) expect(l.datesPending, l.slug).toBe(true);
      for (const s of l.sessions) {
        expect(s.startDate).toMatch(DATE);
        expect(s.endDate).toMatch(DATE);
        expect(s.startDate <= s.endDate).toBe(true);
        for (const t of [s.startTime, s.endTime, s.earlyDropOff, s.latePickup]) if (t) expect(t).toMatch(TIME);
        if (s.price) expect(s.price.amount).toBeGreaterThan(0);
      }
    }
  });

  it("records the city's Juneteenth and July 5 closures only where a site confirms its own dates", () => {
    const raices = listings.find(l => l.slug === "austin-macc-raices-summer-camp")!;
    expect(raices.sessions.map(s => [s.startDate, s.endDate])).toEqual([
      ["2027-06-07", "2027-06-25"], ["2027-06-28", "2027-07-16"], ["2027-07-19", "2027-08-06"],
    ]);
    expect(raices.note).toMatch(/June 18/);
    expect(raices.sessions.some(s => s.price)).toBe(false);
    const parks = listings.filter(l => l.provider === "Austin Parks and Recreation").map(l => l.slug);
    expect(parks).toEqual([
      "austin-macc-raices-summer-camp", "austin-macc-siembra-spring-break-camp", "austin-carver-museum-summer-camp",
    ]);
  });

  it("keeps one YMCA Y-center program on the common weeks, without per-center grids or select-camp week 11", () => {
    const ymca = listings.filter(l => l.provider === "Greater Austin YMCA" && l.campType === "SUMMER_DAY");
    expect(ymca.map(l => l.slug)).toEqual(["austin-ymca-y-center-full-day-summer-camp", "austin-ymca-camp-moody-adventure-camp"]);
    const [centers, moody] = ymca;
    expect(centers).toMatchObject({ address: "" });
    expect(centers.zip).toBeUndefined();
    expect(centers.sessions).toHaveLength(10);
    expect(centers.sessions.at(-1)!.endDate).toBe("2027-08-06");
    expect(moody).toMatchObject({ city: "Buda", zip: "78610" });
    expect(moody.sessions.map(s => [s.startDate, s.endDate]).at(-1)).toEqual(["2027-08-02", "2027-08-06"]);
  });

  it("lists Sunshine Camps' published 10-day stays without inventing shorter ones for 8-year-olds", () => {
    const sunshine = listings.find(l => l.slug === "austin-sunshine-camps-zilker-summer-camp")!;
    expect(sunshine.minAge).toBe(9);
    expect(sunshine.sessions).toHaveLength(4);
    expect(sunshine.sessions.every(s => !s.price && !s.startTime)).toBe(true);
  });

  it("puts both Zilker Sunshine Camps at the co-located Zilker Lodge address the camp's own pages give", () => {
    for (const slug of ["austin-sunshine-camps-zilker-summer-camp", "austin-sunshine-camps-zilker-spring-break-camp"]) {
      expect(bySlug(slug)).toMatchObject({ address: "Zilker Lodge, 2225 Andrew Zilker Road", zip: "78746" });
      expect(bySlug(slug).note).toMatch(/where-to-find-us.*venue\/zilker-lodge.*Census geocoder/);
    }
  });

  it("adds YMCA spring break for the named Y centers and Camp Moody, with their own ages and hours and no fee", () => {
    const centers = bySlug("austin-ymca-y-center-spring-break-camp");
    const moody = bySlug("austin-ymca-camp-moody-spring-break-camp");
    const summerMoody = bySlug("austin-ymca-camp-moody-adventure-camp");
    for (const l of [centers, moody]) {
      expect(l.campType).toBe("SCHOOL_BREAK");
      expect(dates(l)).toEqual([["2027-03-15", "2027-03-19"]]);
      expect(l.sessions[0].price).toBeUndefined();
    }
    expect(centers).toMatchObject({ address: "", minAge: 5, maxAge: 12 });
    expect(centers.zip).toBeUndefined();
    expect(centers.sessions[0]).toMatchObject({ startTime: "8:00 AM", endTime: "6:00 PM" });
    expect(moody).toMatchObject({ city: summerMoody.city, address: summerMoody.address, zip: summerMoody.zip, minAge: 8, maxAge: 13 });
    expect(moody.sessions[0]).toMatchObject({ startTime: "8:00 AM", endTime: "5:00 PM" });
  });

  it("gives every Earth Native day camp Bushcraft's nine weeks and prices, with 4 pm pickup only where offered", () => {
    const native = listings.filter(l => l.provider === "Earth Native Wilderness School");
    const bush = bySlug("austin-earth-native-bushcraft-survival-camp");
    expect(native.map(l => [l.slug, l.zip, l.minAge, l.maxAge])).toEqual([
      ["austin-earth-native-bushcraft-survival-camp", "78744", 9, 13],
      ["austin-earth-native-nature-quest-camp", "78744", 6, 10],
      ["austin-earth-native-forest-explorers-camp", "78744", 4, 5],
      ["austin-earth-native-mission-wild-camp-georgetown", "78628", 6, 10],
    ]);
    for (const l of native) {
      expect(l.sessions.map(s => [s.startDate, s.endDate, s.startTime, s.endTime, s.price?.amount]), l.slug)
        .toEqual(bush.sessions.map(s => [s.startDate, s.endDate, s.startTime, s.endTime, s.price?.amount]));
      expect(l.sessions.every(s => s.latePickup === (l.slug.match(/bushcraft|nature-quest/) ? "4:00 PM" : undefined)), l.slug).toBe(true);
      expect(l.city).not.toBe("Bastrop");
    }
    expect(bySlug("austin-earth-native-mission-wild-camp-georgetown")).toMatchObject({ city: "Georgetown", address: "Garey Park, 6450 RM 2243" });
  });

  it("lists UTeach's three academy camps as one five-week block each, with the closures up front", () => {
    const academy = ["physics-and-math", "research-and-statistics", "engineering-and-computer-science"].map(k => bySlug(`austin-ut-${k}-camp`));
    expect(academy.map(l => [l.minGrade, l.maxGrade])).toEqual([[8, 9], [9, 10], [10, 11]]);
    for (const l of academy) {
      expect(l).toMatchObject({ address: "", provider: "UTeach Outreach" });
      expect(l.zip).toBeUndefined();
      expect(l.sessions).toEqual([expect.objectContaining({ startDate: "2027-06-14", endDate: "2027-07-22", startTime: "9:00 AM", endTime: "4:00 PM",
        price: expect.objectContaining({ amount: 2700, unit: "PER_SESSION" }) })]);
      for (const text of [l.sessions[0].label, l.description]) expect(text).toMatch(/June 21 or June 28–July 1/);
    }
  });

  it("holds pending programs without dates, and keeps venues only where 2027 pages give them", () => {
    expect(listings.filter(l => l.datesPending).map(l => [l.slug, l.address, l.zip ?? null])).toEqual(expect.arrayContaining([
      ["austin-girlstart-summer-camp", "1400 W. Anderson Lane", "78757"],
      ["austin-creative-action-summer-camp", "", null],
      ["austin-contemporary-austin-kids-summer-art-classes", "", null],
      ["austin-bat-cave-creative-writing-camps", "", null],
      ["austin-steve-and-kates-camp-austin-south", "", null],
      // Two conflicting street numbers for the pickup point: ZIP only.
      ["austin-texas-climbing-adventures-youth-camp", "", "78704"],
    ]));
    expect(bySlug("austin-texas-climbing-adventures-youth-camp").description).toMatch(/South Lamar pickup point \(confirm the meeting point/);
    expect(bySlug("austin-art-barn-summer-camp")).toMatchObject({ city: "Leander", address: "14284 FM 2769", zip: "78641" });
    expect(bySlug("austin-ymca-camp-twin-lakes-overnight")).toMatchObject({ city: "Cedar Park", address: "1902 S Bell Blvd", zip: "78613" });
    expect(bySlug("austin-griffin-school-summer-arts-camps").sessions).toEqual([expect.objectContaining({ startDate: "2027-06-07", endDate: "2027-06-11" })]);
  });

  it("starts Cordovan's two younger Cedar Park groups with the 4-day June week and says so", () => {
    for (const age of ["5-7", "8-12"]) {
      const l = bySlug(`austin-cordovan-cedar-park-full-day-art-camp-${age}`);
      expect(l.sessions[0]).toMatchObject({ startDate: "2027-06-01", endDate: "2027-06-04", label: "Week of 6/1 (4 days)" });
      expect(l.description).toMatch(/4-day week Tuesday–Friday/);
      expect(l.note).not.toMatch(/4-day June 1–4 week are also listed/);
    }
    expect(listings.filter(l => l.provider === "Cordovan Art School").map(l => l.city))
      .toEqual(expect.arrayContaining(["Cedar Park", "Georgetown", "Austin", "Round Rock"]));
  });
});
