import { getAllCamps } from './camp-repository';
import { getSavedCamps } from './save-repository';
import { scheduledInWeek, SUMMER_WEEKS, CATEGORY_LABELS, STATUS_CONFIG } from './types';
import { sessionHours } from './public-availability';
import { mayConflict, sessionEstimate } from './summer-plan';
import { routes } from './routes';
import { isCampVerified } from './trust';
import { formatCampDate } from './date-format';

// Suggestions are computed for this request. Never add private selections to
// a shared board, public response, or analytics payload.
export async function suggestSessions(member: string, start: string) {
  const week = SUMMER_WEEKS.find(w => w.start === start);
  if (!week) return [];
  const saved = await getSavedCamps(member);
  const areas = [...new Set(saved.map(r => r.camp.communitySlug))];
  const ids = new Set(saved.map(r => r.campId));
  const planned = saved.flatMap(r => r.camp.schedules.filter(s => r.selectedSessions?.includes(s.id)));
  const groups = await Promise.all(areas.map(async area => {
    const here = saved.filter(r => r.camp.communitySlug === area).map(r => r.camp);
    const camps = await getAllCamps(area);
    return camps.flatMap(c => {
      if (ids.has(c.id) || ['CLOSED','FULL','WAITLIST'].includes(c.registrationStatus)) return [];
      const activity = (c.categories?.length ? c.categories : [c.category]).find(k =>
        here.some(savedCamp => savedCamp.campType === c.campType &&
          (savedCamp.categories?.length ? savedCamp.categories : [savedCamp.category]).includes(k)));
      if (!activity) return [];
      const session = c.schedules.find(s => scheduledInWeek({schedules:[s]},week) && !planned.some(p => mayConflict(s,p)));
      if (!session) return [];
      const when = [session.startDate,session.endDate !== session.startDate && session.endDate].filter(Boolean)
        .map(day => formatCampDate(String(day),{month:'short',day:'numeric'})).join(' – ');
      return [{
        name:c.name, href:routes.campDetail(area,c.slug)+'#session-'+encodeURIComponent(session.id),
        reason: CATEGORY_LABELS[activity]+' in '+c.displayName+' matches your saves',
        session:[session.label,when,sessionHours(session),STATUS_CONFIG[c.registrationStatus].label].filter(Boolean).join(' · '),
        price:sessionEstimate({session,pricing:c.pricing}),
        rank: Number(c.registrationStatus === 'OPEN')*4 + Number(isCampVerified(c))*2 + Number(!!sessionHours(session)),
      }];
    });
  }));
  return groups.flat().sort((a,b) => b.rank-a.rank || a.name.localeCompare(b.name)).slice(0,3);
}
